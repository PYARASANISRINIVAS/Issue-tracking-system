"""Notifications when an issue changes: a row per person for the in-app bell, and an
email: every change for the employee who raised the issue, the ones to act on for agents.

record() is called from log() in the same transaction as the activity row, so a
notification exists only if the change was saved. Emails are marked 'pending' and sent
by a background thread after the commit, so a slow mail server never slows a request.
"""
import logging
import os
import threading

import email_template
import mailer
from database import get_db

log = logging.getLogger(__name__)

# Changes worth an email as well as the bell. The employee who raised the issue gets an
# email for every update; agents only for the ones they must act on.
EMAIL_TO_AGENT = {"reopened", "assigned", "sla_warning", "sla_breached"}
EMAIL_TO_MANAGER = {"sla_warning", "sla_breached"}

_wake = threading.Event()
_started = False
_start_lock = threading.Lock()


def _users(conn, names):
    """Active users among names, as {username: email}."""
    names = [n for n in dict.fromkeys(names) if n]
    if not names:
        return {}
    rows = conn.execute(
        f"SELECT username, email FROM users WHERE deleted_at IS NULL AND username IN ({','.join('?' * len(names))})",
        names).fetchall()
    return {r["username"]: r["email"] for r in rows}


def _message(issue, actor, action, from_status, to_status):
    ref = f"#{issue['id']} {issue['title']}"
    if action == "raised":
        return f"New issue {ref} in {issue['department']}, raised by {actor}"
    if action == "status_changed":
        return f"{ref}: {from_status} → {to_status} by {actor}"
    if action == "reopened":
        return f"{ref} was reopened by {actor}"
    if action == "withdrawn":
        return f"{ref} was withdrawn by {actor}"
    if action == "confirmed_closed":
        return f"{ref} was confirmed fixed and closed by {actor}"
    if action == "routed":
        return f"{ref} was moved from {from_status} to {to_status} by {actor}"
    if action == "assigned":
        return f"{ref} was assigned to {to_status} by {actor}"
    if action == "commented":
        return f"New message from {actor} on {ref}"
    if action == "sla_warning":
        return f"{ref}: the {to_status} deadline is close (80% of the time used)"
    if action == "sla_breached":
        return f"{ref}: the {to_status} deadline has passed"
    return None


def _recipients(conn, issue, action, to_status, actor=None):
    """[(username, kind)] where kind is 'reporter' or 'agent'."""
    reporter, agent = issue["raised_by"], issue["assigned_to"]
    company = issue["company_id"]   # only people of the issue's company are ever told
    if action == "raised":   # a new issue nobody could take: every agent of its department
        if agent:
            return []          # it went straight to one agent; the "assigned" notice tells them
        rows = conn.execute("SELECT username FROM users WHERE role='agent' AND company_id=? AND department=? "
                            "AND deleted_at IS NULL", (company, issue["department"])).fetchall()
        return [(r["username"], "team") for r in rows]
    if action == "status_changed":
        return [(reporter, "reporter")]
    if action == "reopened":
        return [(agent, "agent"), (reporter, "reporter")]
    if action in ("withdrawn", "confirmed_closed"):
        return [(agent, "agent")]
    if action == "routed":
        return [(reporter, "reporter")]
    if action == "assigned":
        return [(to_status, "agent"), (reporter, "reporter")]
    if action in ("sla_warning", "sla_breached"):
        # Warning: the agent who has it (or the department's agents, if nobody does).
        # Breach: the same, plus every manager, so it is escalated.
        if agent:
            people = [(agent, "agent")]
        else:
            rows = conn.execute("SELECT username FROM users WHERE role='agent' AND company_id=? AND department=? "
                                "AND deleted_at IS NULL", (company, issue["department"])).fetchall()
            people = [(r["username"], "agent") for r in rows]
        if action == "sla_breached" or not agent:
            rows = conn.execute("SELECT username FROM users WHERE role='manager' AND company_id=? "
                                "AND deleted_at IS NULL", (company,)).fetchall()
            people += [(r["username"], "manager") for r in rows]
        return people
    if action == "commented":
        # The employee writes: their agent, or the whole department while nobody has it.
        # Staff write: the employee, and the assigned agent if someone else wrote.
        staff = conn.execute("SELECT role FROM users WHERE username=?", (actor,)).fetchone()
        if actor == reporter or not staff or staff["role"] == "employee":
            if agent:
                return [(agent, "agent")]
            rows = conn.execute("SELECT username FROM users WHERE role='agent' AND company_id=? AND department=? "
                                "AND deleted_at IS NULL", (company, issue["department"])).fetchall()
            return [(r["username"], "team") for r in rows]
        return [(reporter, "reporter"), (agent, "agent")]
    return []


def record(conn, issue_id, actor, action, from_status=None, to_status=None, note=None):
    """Adds notification rows for this change. Never notifies the person who made it.
    The employee who raised the issue gets an email for every change; agents for the ones they act on."""
    issue = conn.execute("SELECT id, company_id, title, department, raised_by, assigned_to FROM issues WHERE id=?",
                         (issue_id,)).fetchone()
    if not issue:
        return
    message = _message(issue, actor, action, from_status, to_status)
    if not message:
        return
    wanted = [(u, k) for u, k in _recipients(conn, issue, action, to_status, actor) if u and u != actor]
    emails = _users(conn, [u for u, _ in wanted])
    seen = set()
    for username, kind in wanted:
        if username in seen or username not in emails:
            continue
        seen.add(username)
        important = (True if kind == "reporter"
                     else action in EMAIL_TO_AGENT if kind == "agent"
                     else action in EMAIL_TO_MANAGER if kind == "manager"
                     else False)   # new issues for the team: bell only
        conn.execute(
            "INSERT INTO notifications (username, issue_id, action, message, note, email_status, to_status) "
            "VALUES (?,?,?,?,?,?,?)",
            (username, issue_id, action, message, note, "pending" if important else None,
             to_status if action in ("status_changed", "sla_warning", "sla_breached") else None))
    if seen:
        _wake.set()


# ---- email sending ----

def _issue_link(issue_id):
    url = os.getenv("APP_URL", "").strip().rstrip("/")
    if url.endswith("/login"):
        url = url[: -len("/login")]
    return f"{url}/issues/{issue_id}" if url else ""


def _email_parts(row):
    """(subject, heading, badge, tone, note_label) for one notification row."""
    action, iid = row["action"], row["issue_id"]
    status = (row["to_status"] if action == "status_changed" else None) or row["status"]   # the status this update set
    for_agent = row["username"] == row["assigned_to"] and row["username"] != row["raised_by"]
    if action == "status_changed":
        if status == "Resolved":
            return (f"Issue #{iid} is resolved", "Your issue is resolved", "Resolved", "green", "Resolution note")
        if status == "Closed":
            return (f"Issue #{iid} is closed", "Your issue is closed", "Closed", "slate", "Note")
        return (f"Issue #{iid} is now {status}", f"Your issue is now {status}", status, "blue", "Note")
    if action == "reopened":
        return (f"Issue #{iid} was reopened", "An issue was reopened", "Reopened", "amber", "Reason")
    if action == "routed":
        return (f"Issue #{iid} moved to {row['department']}", f"Your issue moved to {row['department']}",
                "Moved", "purple", "Note")
    if action == "assigned":
        if for_agent:
            return (f"Issue #{iid} was assigned to you", "A new issue is assigned to you", "Assigned", "blue", "Note")
        return (f"Issue #{iid} has an agent", f"{row['assigned_to'] or 'An agent'} is handling your issue",
                "Assigned", "blue", "Note")
    if action == "commented":
        return (f"New message on issue #{iid}", "You have a new message", "Message", "purple", "Message")
    if action == "sla_warning":
        return (f"Issue #{iid}: {row['to_status']} deadline is close", f"The {row['to_status']} deadline is close",
                "SLA warning", "amber", "Deadline")
    if action == "sla_breached":
        return (f"Issue #{iid}: {row['to_status']} deadline missed", f"The {row['to_status']} deadline was missed",
                "SLA breached", "red", "Deadline")
    if action == "withdrawn":
        return (f"Issue #{iid} was withdrawn", "An issue was withdrawn", "Withdrawn", "slate", "Note")
    if action == "confirmed_closed":
        return (f"Issue #{iid} was confirmed fixed", "The employee confirmed the fix", "Closed", "green", "Note")
    if action == "common_issue":
        return (f"Common issue in {row['department']}: many reports of the same problem",
                "The same problem is being reported many times", "Common issue", "red", "What to do")
    return (f"Update on issue #{iid}", "Update on an issue", "Update", "slate", "Note")


def _email(row):
    """(subject, plain text, html) for one notification row."""
    subject, heading, badge, tone, note_label = _email_parts(row)
    common_issue = row["action"] == "common_issue"
    link = _issue_link(row["issue_id"])
    if common_issue and link:
        link = link.rsplit("/issues/", 1)[0] + "/common"
    # The assignment reason ("Least busy agent in IT") is internal: the agent doesn't need it.
    for_agent = row["username"] == row["assigned_to"] and row["username"] != row["raised_by"]
    note = None if (row["action"] == "assigned" and for_agent) else row["note"]
    rows = [("Issue", f"#{row['issue_id']} {row['title']}"), ("Department", row["department"]),
            ("Status", (row["to_status"] if row["action"] == "status_changed" else None) or row["status"]), ("Handled by", row["assigned_to"] or "Not assigned yet")]
    if common_issue:
        rows = [("Department", row["department"]), ("Latest report", f"#{row['issue_id']} {row['title']}")]
    html = email_template.render(badge=badge, tone=tone, heading=heading, intro=row["message"] + ".",
                                 rows=rows, note=note, note_label=note_label, button_url=link or None,
                                 footer="You get this email because of an update on an issue you raised or handle.")
    text = ["Hello,", "", heading + ".", row["message"] + ".", ""]
    text += [f"{k}: {v}" for k, v in rows]
    if note:
        text += ["", f"{note_label}: {note}"]
    if link:
        text += ["", f"{'See the common issues' if common_issue else 'Open the issue'}: {link}"]
    text += ["", "Team Acxelin"]
    return subject, "\n".join(text), html


def send_pending():
    """Sends every pending email once. Marks each sent, failed or skipped."""
    conn = get_db()
    try:
        rows = conn.execute(
            "SELECT n.*, u.email, i.title, i.department, i.status, i.assigned_to, i.raised_by "
            "FROM notifications n JOIN users u ON u.username = n.username "
            "JOIN issues i ON i.id = n.issue_id "
            "WHERE n.email_status='pending' ORDER BY n.id LIMIT 50").fetchall()
        for row in rows:
            if not mailer.deliverable(row["email"]) or not mailer.configured():
                status = "skipped"
            else:
                subject, text, html = _email(row)
                sent, _ = mailer.send(row["email"], subject, text, html=html)
                status = "sent" if sent else "failed"
            conn.execute("UPDATE notifications SET email_status=? WHERE id=?", (status, row["id"]))
            conn.commit()
        # pending emails whose issue is gone: nothing to send
        conn.execute("UPDATE notifications SET email_status='skipped' WHERE email_status='pending' "
                     "AND issue_id NOT IN (SELECT id FROM issues)")
        conn.commit()
    finally:
        conn.close()


def _check_sla():
    """Every minute: SLA warnings and breaches (they become notifications, sent below)."""
    import sla
    conn = get_db()
    try:
        sla.check(conn)
    except Exception as e:
        log.warning("SLA check failed: %s", type(e).__name__)
    finally:
        conn.close()


def _worker():
    while True:
        _wake.wait(timeout=60)
        _wake.clear()
        try:
            _check_sla()
            send_pending()
        except Exception as e:   # keep the worker alive whatever happens
            log.warning("Notification emails failed: %s", type(e).__name__)


def start_worker():
    global _started
    with _start_lock:
        if not _started:
            threading.Thread(target=_worker, name="notify-email", daemon=True).start()
            _started = True
            _wake.set()   # send anything left pending from before a restart
