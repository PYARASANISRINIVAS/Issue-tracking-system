"""Shared database writes for issues, used by both the API routes and the
intake chatbot so an issue is saved the same way whichever path raised it."""
import json
import sqlite3

import common
import notify
import sla
import priority as prio


def log(conn, issue_id, actor, action, from_status=None, to_status=None, note=None):
    conn.execute(
        "INSERT INTO activity (issue_id, actor, action, from_status, to_status, note) VALUES (?,?,?,?,?,?)",
        (issue_id, actor, action, from_status, to_status, note))
    sla.on_event(conn, issue_id, action, from_status, to_status)   # keep the SLA deadlines in step
    notify.record(conn, issue_id, actor, action, from_status, to_status, note)


OPEN_STATUSES = ("Open", "Acknowledged", "Working", "Reopened")


def least_busy_agent(conn, company_id, department):
    """Among the company department's AVAILABLE agents, the one with the fewest open issues assigned
    to them. Ties go to the agent who was given an issue longest ago (or never), then by name.
    None if no agent of the department is available (the issue waits in the queue)."""
    row = conn.execute(
        f"""SELECT u.username,
                   (SELECT COUNT(*) FROM issues i WHERE i.assigned_to = u.username
                      AND i.status IN ({','.join('?' * len(OPEN_STATUSES))})) AS open_count,
                   (SELECT MAX(a.id) FROM activity a WHERE a.action = 'assigned' AND a.to_status = u.username) AS last_given
              FROM users u
             WHERE u.role = 'agent' AND u.company_id = ? AND u.department = ? AND u.deleted_at IS NULL
               AND COALESCE(u.available, 1) = 1
             ORDER BY open_count, COALESCE(last_given, 0), u.username
             LIMIT 1""",
        (*OPEN_STATUSES, company_id, department)).fetchone()
    return row["username"] if row else None


def auto_assign(conn, issue_id, department):
    """Gives the issue to the least busy agent of its department. Returns the agent, or None
    if no agent of the department is available (the issue then waits in the department's queue)."""
    company_id = conn.execute("SELECT company_id FROM issues WHERE id=?", (issue_id,)).fetchone()[0]
    agent = least_busy_agent(conn, company_id, department)
    if agent:
        conn.execute("UPDATE issues SET assigned_to=?, updated_at=CURRENT_TIMESTAMP WHERE id=?", (agent, issue_id))
        log(conn, issue_id, "assistant", "assigned", None, agent, f"Least busy agent in {department}")
    return agent


def create_issue(conn, username, data, via="form"):
    """data: title, description, department, category, sub_category, priority,
    and optionally urgency, scope, priority_suggested, priority_reason,
    actions_taken (list), intake_original, intake_transcript (list). Caller commits."""
    transcript = data.get("intake_transcript")
    # The issue belongs to the company of the person who raised it.
    company_id = conn.execute("SELECT company_id FROM users WHERE username=?", (username,)).fetchone()[0]
    if not company_id:
        raise ValueError("This account doesn't belong to a company")
    cur = conn.execute(
        """INSERT INTO issues (company_id, title, description, department, category, sub_category, priority,
                               raised_by, urgency, scope, priority_suggested, priority_reason,
                               actions_taken, intake_original, intake_transcript)
           VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)""",
        (company_id, data["title"], data.get("description"), data["department"], data.get("category"),
         data.get("sub_category"), data.get("priority") or "Medium", username,
         data.get("urgency"), data.get("scope"), data.get("priority_suggested"),
         data.get("priority_reason"), json.dumps(data.get("actions_taken") or []),
         data.get("intake_original"), json.dumps(transcript) if transcript else None))
    issue_id = cur.lastrowid
    # Pick the agent before the "raised" notice: agents see only their own issues, so the
    # department hears about a new issue only when nobody could take it (see notify).
    agent = least_busy_agent(conn, company_id, data["department"])
    if agent:
        conn.execute("UPDATE issues SET assigned_to=? WHERE id=?", (agent, issue_id))
    log(conn, issue_id, username, "raised", None, "Open",
        "Raised through the assistant" if via == "assistant" else None)
    if via == "assistant" and data.get("priority_suggested"):
        changed = data.get("priority") != data.get("priority_suggested")
        log(conn, issue_id, "assistant", "auto_routed", None, data["department"],
            f"Suggested priority {data['priority_suggested']}"
            + (f", changed by requester to {data.get('priority')}" if changed else ""))
    if agent:
        log(conn, issue_id, "assistant", "assigned", None, agent, f"Least busy agent in {data['department']}")
    link_attachments(conn, issue_id, username, data.get("attachment_ids") or [])
    common.check(conn, issue_id)   # the same sub-category many times: tell the department and managers
    return issue_id


def link_attachments(conn, issue_id, username, ids):
    """Attaches images the employee uploaded (and not yet used) to their new issue. At most 3."""
    for aid in list(dict.fromkeys(ids))[:3]:
        conn.execute("UPDATE attachments SET issue_id=? WHERE id=? AND uploaded_by=? AND issue_id IS NULL",
                     (issue_id, aid, username))


def acknowledge(conn, issue_id, username):
    """Adds a 'me too'. Returns the new count, or None if already acknowledged.
    Raises priority one level when the count reaches the threshold. Caller commits."""
    issue = conn.execute("SELECT raised_by, priority, company_id FROM issues WHERE id=?", (issue_id,)).fetchone()
    me = conn.execute("SELECT company_id FROM users WHERE username=?", (username,)).fetchone()
    if not issue or not me or me["company_id"] != issue["company_id"]:
        return None   # only people of the issue's own company
    if issue["raised_by"] == username:
        return None
    try:
        conn.execute("INSERT INTO acknowledgements (issue_id, username) VALUES (?,?)", (issue_id, username))
    except sqlite3.IntegrityError:  # already acknowledged
        return None
    count = conn.execute("SELECT COUNT(*) FROM acknowledgements WHERE issue_id=?", (issue_id,)).fetchone()[0]
    log(conn, issue_id, username, "acknowledged", None, None, "Affected too (me too)")
    if count == prio.ME_TOO_BUMP_AT and issue["priority"] != "Urgent":
        new = prio.bump_for_me_too(issue["priority"] or "Medium")
        conn.execute("UPDATE issues SET priority=?, updated_at=CURRENT_TIMESTAMP WHERE id=?", (new, issue_id))
        log(conn, issue_id, "assistant", "priority_raised", issue["priority"], new,
            f"{count} people affected")
    return count


def record_intake_outcome(conn, username, outcome, issue_id=None):
    conn.execute(
        "INSERT INTO intake_outcomes (username, outcome, issue_id) VALUES (?,?,?)",
        (username, outcome, issue_id))
