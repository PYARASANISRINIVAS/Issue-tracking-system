"""Common issues: the same problem reported again and again.

When THRESHOLD or more different people raise open issues of the same department, category and
sub-category within WINDOW_HOURS, they form a "common issue". Every agent of that department and every manager
gets one special notice (bell + email), and it shows in the Common issues tab, so the team can
fix the cause once. Later reports of the same sub-category join it without notifying again.
It ends by itself when none of its issues is open any more.

This is separate from department alerts (alerts.py), which agents post by hand for employees.
The admin sets how many people and how many hours for each department (table common_issue_rules,
Admin > Common issues); a department without its own rule uses COMMON_ISSUE_THRESHOLD (default 3) and
COMMON_ISSUE_HOURS (default 24) from backend/.env. Each department can also switch the check off.
From a common issue an agent or manager can post a department alert, filled in for them; the people
who reported it then also get an email.
"""
import os

import notify

OPEN_STATUSES = ("Open", "Acknowledged", "Working", "Reopened")
_OPEN = "(" + ",".join(f"'{s}'" for s in OPEN_STATUSES) + ")"


def default_threshold():
    try:
        return max(2, int(os.getenv("COMMON_ISSUE_THRESHOLD", "3")))
    except ValueError:
        return 3


def default_hours():
    try:
        return max(1, int(os.getenv("COMMON_ISSUE_HOURS", "24")))
    except ValueError:
        return 24


def init(conn):
    conn.execute("""
        CREATE TABLE IF NOT EXISTS common_issues (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            department TEXT NOT NULL,
            category TEXT,
            sub_category TEXT NOT NULL,
            started_at TEXT DEFAULT CURRENT_TIMESTAMP,
            last_report_at TEXT DEFAULT CURRENT_TIMESTAMP,
            ended_at TEXT
        )
    """)
    conn.execute("CREATE INDEX IF NOT EXISTS common_issues_key ON common_issues (department, sub_category, ended_at)")
    cols = {r[1] for r in conn.execute("PRAGMA table_info(common_issues)")}
    if "alert_id" not in cols:   # the department alert posted for it, if any
        conn.execute("ALTER TABLE common_issues ADD COLUMN alert_id INTEGER")
    if "closed_by" not in cols:  # closed by hand (an agent or manager), not ended by itself
        conn.execute("ALTER TABLE common_issues ADD COLUMN closed_by TEXT")
    conn.execute("""
        CREATE TABLE IF NOT EXISTS common_issue_rules (
            company_id INTEGER NOT NULL,
            department TEXT NOT NULL,
            threshold INTEGER NOT NULL,
            hours INTEGER NOT NULL,
            enabled INTEGER NOT NULL DEFAULT 1,
            updated_by TEXT,
            updated_at TEXT DEFAULT CURRENT_TIMESTAMP,
            PRIMARY KEY (company_id, department)
        )
    """)


MIN_PEOPLE, MAX_PEOPLE, MIN_HOURS, MAX_HOURS = 2, 100, 1, 24 * 30


def rule(conn, company_id, department):
    """{threshold, hours, enabled, custom} for one of a company's departments."""
    r = conn.execute("SELECT threshold, hours, enabled FROM common_issue_rules WHERE company_id=? AND department=?",
                     (company_id, department)).fetchone()
    if r:
        return {"threshold": r["threshold"], "hours": r["hours"], "enabled": bool(r["enabled"]), "custom": True}
    return {"threshold": default_threshold(), "hours": default_hours(), "enabled": True, "custom": False}


def rules(conn, company_id, departments):
    return [{"department": d, **rule(conn, company_id, d)} for d in departments]


def save_rules(conn, company_id, actor, items):
    for it in items:
        conn.execute(
            "INSERT INTO common_issue_rules (company_id, department, threshold, hours, enabled, updated_by) "
            "VALUES (?,?,?,?,?,?) ON CONFLICT(company_id, department) DO UPDATE SET threshold=excluded.threshold, hours=excluded.hours, "
            "enabled=excluded.enabled, updated_by=excluded.updated_by, updated_at=CURRENT_TIMESTAMP",
            (company_id, it["department"], it["threshold"], it["hours"], 1 if it["enabled"] else 0, actor))


def _issues(conn, group):
    """Every issue of the group: same sub-category, raised since the first report of the window."""
    hours = rule(conn, group["company_id"], group["department"])["hours"]
    return conn.execute(
        """SELECT id, company_id, title, status, raised_by, assigned_to, department, created_at FROM issues
            WHERE company_id=? AND department=? AND COALESCE(category,'')=COALESCE(?, '') AND sub_category=?
              AND created_at >= datetime(?, ?)
            ORDER BY created_at DESC""",
        (group["company_id"], group["department"], group["category"], group["sub_category"],
         group["started_at"], f"-{hours} hours")).fetchall()


def check(conn, issue_id):
    """Called when an issue is raised. Starts a common issue (and notifies) when this report
    makes THRESHOLD open reports of the same sub-category; otherwise updates an active one."""
    issue = conn.execute("SELECT id, company_id, department, category, sub_category, raised_by FROM issues WHERE id=?",
                         (issue_id,)).fetchone()
    if not issue or not issue["sub_category"]:
        return None   # without a sub-category we can't tell it's the same problem
    r = rule(conn, issue["company_id"], issue["department"])
    if not r["enabled"]:
        return None
    key = (issue["company_id"], issue["department"], issue["category"], issue["sub_category"])
    active = conn.execute(
        "SELECT * FROM common_issues WHERE company_id=? AND department=? AND COALESCE(category,'')=COALESCE(?, '') "
        "AND sub_category=? AND ended_at IS NULL", key).fetchone()
    if active:
        conn.execute("UPDATE common_issues SET last_report_at=CURRENT_TIMESTAMP WHERE id=?", (active["id"],))
        return active["id"]
    # After someone closed one by hand, only reports raised since then count, so the same
    # reports don't start it again at once.
    closed = conn.execute(
        "SELECT MAX(ended_at) FROM common_issues WHERE company_id=? AND department=? AND COALESCE(category,'')=COALESCE(?, '') "
        "AND sub_category=? AND closed_by IS NOT NULL", key).fetchone()[0] or "1970-01-01 00:00:00"
    # Different people, so one person reporting the same thing again doesn't alert the team.
    count = conn.execute(
        f"""SELECT COUNT(DISTINCT raised_by) FROM issues
             WHERE company_id=? AND department=? AND COALESCE(category,'')=COALESCE(?, '') AND sub_category=?
               AND status IN {_OPEN} AND created_at >= datetime('now', ?) AND created_at > ?""",
        (*key, f"-{r['hours']} hours", closed)).fetchone()[0]
    if count < r["threshold"]:
        return None
    cur = conn.execute("INSERT INTO common_issues (company_id, department, category, sub_category) VALUES (?,?,?,?)", key)
    _notify(conn, cur.lastrowid, issue, count, r["hours"])
    return cur.lastrowid


def _notify(conn, group_id, issue, count, hours):
    """One special notice to every agent of the department and every manager (bell + email)."""
    label = issue["sub_category"] + (f" ({issue['category']})" if issue["category"] else "")
    message = (f"Common issue in {issue['department']}: {count} people reported {label} "
               f"in the last {hours} hours")
    note = "Fixing the cause once may solve all of these reports. See the Common issues tab."
    people = conn.execute(
        "SELECT username FROM users WHERE deleted_at IS NULL AND company_id=? AND "
        "((role='agent' AND department=?) OR role='manager')", (issue["company_id"], issue["department"])).fetchall()
    for p in people:
        conn.execute(
            "INSERT INTO notifications (username, issue_id, action, message, note, email_status, to_status) "
            "VALUES (?,?,?,?,?,?,?)",
            (p["username"], issue["id"], "common_issue", message, note, "pending", str(group_id)))
    if people:
        notify._wake.set()


def listing(conn, user, can_see):
    """Common issues for the tab: agents see their department's, managers see all.
    Ends groups that have no open issue left. Issue details only for issues the user may open."""
    if user["role"] == "agent":
        groups = conn.execute("SELECT * FROM common_issues WHERE company_id=? AND department=? ORDER BY id DESC LIMIT 50",
                              (user["company_id"], user.get("department") or "-")).fetchall()
    else:
        groups = conn.execute("SELECT * FROM common_issues WHERE company_id=? ORDER BY id DESC LIMIT 50",
                              (user["company_id"],)).fetchall()
    out = []
    for g in groups:
        rows = _issues(conn, g)
        open_rows = [r for r in rows if r["status"] in OPEN_STATUSES]
        ended = g["ended_at"]
        if not ended and not open_rows:
            conn.execute("UPDATE common_issues SET ended_at=CURRENT_TIMESTAMP WHERE id=?", (g["id"],))
            ended = conn.execute("SELECT ended_at FROM common_issues WHERE id=?", (g["id"],)).fetchone()[0]
        visible = [dict(r) for r in rows if can_see(user, r)]
        out.append({
            "id": g["id"], "department": g["department"], "category": g["category"],
            "sub_category": g["sub_category"], "started_at": g["started_at"],
            "last_report_at": g["last_report_at"], "ended_at": ended, "active": not ended,
            "alert_id": g["alert_id"], "closed_by": g["closed_by"],
            "alert_active": bool(g["alert_id"] and conn.execute(
                "SELECT 1 FROM department_alerts WHERE id=?", (g["alert_id"],)).fetchone()),
            "total": len(rows), "open": len(open_rows),
            "people": len({r["raised_by"] for r in rows}),
            "issues": visible, "hidden": len(rows) - len(visible),
        })
    conn.commit()
    return out



def get(conn, group_id, company_id):
    return conn.execute("SELECT * FROM common_issues WHERE id=? AND company_id=?", (group_id, company_id)).fetchone()


def suggested_alert(group):
    """The alert text filled in for the agent; they can change it before posting."""
    what = group["sub_category"]
    return {"department": group["department"],
            "title": f"{what} problem in {group['department']}: we're on it",
            "message": (f"Many people have reported a problem with {what}"
                        + (f" ({group['category']})" if group["category"] else "")
                        + f". The {group['department']} team knows and is working on it. "
                          "You don't need to raise a new issue; we'll update you when it's fixed.")}


def link_alert(conn, group_id, alert_id):
    conn.execute("UPDATE common_issues SET alert_id=? WHERE id=?", (alert_id, group_id))


def reporters(conn, group):
    """(username, email, issue id) of everyone with an open issue in the group: they get the alert by email."""
    out = {}
    for r in _issues(conn, group):
        if r["status"] in OPEN_STATUSES and r["raised_by"] not in out:
            u = conn.execute("SELECT email FROM users WHERE username=? AND deleted_at IS NULL",
                             (r["raised_by"],)).fetchone()
            if u and u["email"]:
                out[r["raised_by"]] = (r["raised_by"], u["email"], r["id"])
    return list(out.values())


def email_alert(people, department, title, message):
    """Sends the alert by email to the people who reported the problem, in the background."""
    import threading
    import email_template
    import mailer

    def run():
        for username, email, issue_id in people:
            html = email_template.render(
                badge="Alert", tone="amber", heading=title,
                intro=f"The {department} team has posted an alert about the problem you reported.",
                rows=[("Department", department), ("Your issue", f"#{issue_id}")],
                note=message, note_label="Message",
                button_url=(notify._issue_link(issue_id) or None),
                footer="You get this email because you reported this problem.")
            text = "\n".join(["Hello,", "", f"The {department} team has posted an alert: {title}.", "",
                               message or "", "", f"Your issue: #{issue_id}", "", "Team Acxelin"])
            mailer.send(email, f"Alert from {department}: {title}", text, html=html)
    if people and mailer.configured():
        threading.Thread(target=run, daemon=True).start()
    return len(people)


def close(conn, group_id, username):
    """Ends a common issue by hand (a false alarm, or the cause is fixed). Its issues stay as they are."""
    conn.execute("UPDATE common_issues SET ended_at=CURRENT_TIMESTAMP, closed_by=? WHERE id=? AND ended_at IS NULL",
                 (username, group_id))


# ---- "new since you last looked": the numbers on the sidebar ----

def init_seen(conn):
    conn.execute("""
        CREATE TABLE IF NOT EXISTS user_seen (
            username TEXT NOT NULL,
            page TEXT NOT NULL,
            seen_at TEXT NOT NULL,
            PRIMARY KEY (username, page)
        )
    """)


def mark_seen(conn, username, page):
    conn.execute("INSERT INTO user_seen (username, page, seen_at) VALUES (?,?,strftime('%Y-%m-%d %H:%M:%S','now')) "
                 "ON CONFLICT(username, page) DO UPDATE SET seen_at=excluded.seen_at", (username, page))


FIRST_LOOK_HOURS = 24


def _seen(conn, username, page):
    """When the user last opened the page. Someone who has never opened it sees what came in
    the last FIRST_LOOK_HOURS hours as new (not everything ever, and not nothing)."""
    r = conn.execute("SELECT seen_at FROM user_seen WHERE username=? AND page=?", (username, page)).fetchone()
    if r:
        return r["seen_at"]
    return conn.execute("SELECT strftime('%Y-%m-%d %H:%M:%S','now', ?)", (f"-{FIRST_LOOK_HOURS} hours",)).fetchone()[0]


def new_counts(conn, user):
    """{issues, common}: issues and common issues raised since the user last opened those pages,
    among the ones they may see."""
    me = user["username"]
    s_issues, s_common = _seen(conn, me, "issues"), _seen(conn, me, "common")
    cid = user["company_id"]
    if user["role"] == "manager":
        issues = conn.execute("SELECT COUNT(*) FROM issues WHERE company_id=? AND created_at > ? AND raised_by <> ?",
                              (cid, s_issues, me)).fetchone()[0]
        common = conn.execute("SELECT COUNT(*) FROM common_issues WHERE company_id=? AND started_at > ? "
                              "AND ended_at IS NULL", (cid, s_common)).fetchone()[0]
    else:
        dept = user.get("department") or "-"
        issues = conn.execute("SELECT COUNT(*) FROM issues WHERE company_id=? AND department=? "
                              "AND (assigned_to=? OR assigned_to IS NULL) AND created_at > ?",
                              (cid, dept, me, s_issues)).fetchone()[0]
        common = conn.execute("SELECT COUNT(*) FROM common_issues WHERE company_id=? AND department=? AND started_at > ? "
                              "AND ended_at IS NULL", (cid, dept, s_common)).fetchone()[0]
    return {"issues": issues, "common": common}
