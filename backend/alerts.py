"""Department alerts: a short notice a department posts for everyone, such as
"Wi-Fi will not work today". Agents post them for their own department, managers for
any. Posting or editing one notifies employees and the department's agents (bell
only). The assistant checks the active alerts of an issue's department and tells the
employee before raising a ticket.

Times are stored in UTC as 'YYYY-MM-DD HH:MM:SS', like CURRENT_TIMESTAMP, so they
compare with datetime('now') in SQL."""
from datetime import datetime, timezone

COLUMNS = "id, company_id, department, title, message, starts_at, ends_at, created_by, created_at, updated_by, updated_at"
# For now an alert is active from the moment it's posted until its end time (or until
# deleted); the start time is only recorded, not enforced.
ACTIVE_SQL = "(ends_at IS NULL OR ends_at > datetime('now'))"


def to_utc(value):
    """An ISO time from the browser ('2026-12-11T09:30:00.000Z' or with an offset) as a
    UTC 'YYYY-MM-DD HH:MM:SS' string. None stays None. Raises ValueError if it isn't a time."""
    if value in (None, ""):
        return None
    dt = datetime.fromisoformat(str(value).strip().replace("Z", "+00:00"))
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc).strftime("%Y-%m-%d %H:%M:%S")


def is_active(row):
    now = datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M:%S")
    return not row["ends_at"] or row["ends_at"] > now


def as_dict(row):
    d = dict(row)
    d["active"] = is_active(row)
    return d


def get(conn, alert_id, company_id):
    """The alert, only if it belongs to this company."""
    return conn.execute(f"SELECT {COLUMNS} FROM department_alerts WHERE id=? AND company_id=?",
                        (alert_id, company_id)).fetchone()


def listing(conn, company_id, department=None, active_only=False):
    sql, params = f"SELECT {COLUMNS} FROM department_alerts WHERE company_id=?", [company_id]
    if department:
        sql += " AND department=?"
        params.append(department)
    if active_only:
        sql += f" AND {ACTIVE_SQL}"
    else:   # hide alerts that ended more than a week ago
        sql += " AND (ends_at IS NULL OR ends_at > datetime('now', '-7 days'))"
    return [as_dict(r) for r in conn.execute(sql + " ORDER BY starts_at DESC, id DESC", params).fetchall()]


def active(conn, company_id, departments=None):
    """A company's active alerts, optionally only for these departments, for the assistant."""
    rows = conn.execute(f"SELECT {COLUMNS} FROM department_alerts WHERE company_id=? AND {ACTIVE_SQL} "
                        "ORDER BY id DESC", (company_id,)).fetchall()
    return [dict(r) for r in rows if departments is None or r["department"] in departments]


def _notify(conn, alert_id, company_id, actor, action):
    """Bell for every active employee and the department's agents of the company; never the author."""
    a = get(conn, alert_id, company_id)
    label = "alert updated" if action == "alert_updated" else "alert"
    message = f"{a['department']} {label}: {a['title']}"
    rows = conn.execute(
        "SELECT username FROM users WHERE deleted_at IS NULL AND username <> ? AND company_id = ? "
        "AND (role = 'employee' OR (role = 'agent' AND department = ?))", (actor, company_id, a["department"])).fetchall()
    conn.executemany(
        "INSERT INTO notifications (username, alert_id, action, message, note) VALUES (?,?,?,?,?)",
        [(r["username"], alert_id, action, message, a["message"]) for r in rows])
    return len(rows)


def create(conn, company_id, actor, department, title, message, starts_at, ends_at):
    cur = conn.execute(
        "INSERT INTO department_alerts (company_id, department, title, message, starts_at, ends_at, created_by) "
        "VALUES (?,?,?,?,?,?,?)", (company_id, department, title, message, starts_at, ends_at, actor))
    _notify(conn, cur.lastrowid, company_id, actor, "alert_created")
    return cur.lastrowid


def update(conn, company_id, alert_id, actor, department, title, message, starts_at, ends_at):
    conn.execute(
        "UPDATE department_alerts SET department=?, title=?, message=?, starts_at=?, ends_at=?, "
        "updated_by=?, updated_at=CURRENT_TIMESTAMP WHERE id=? AND company_id=?",
        (department, title, message, starts_at, ends_at, actor, alert_id, company_id))
    _notify(conn, alert_id, company_id, actor, "alert_updated")


def delete(conn, company_id, alert_id):
    """Removes the alert and its notifications, so nobody is sent to an alert that's gone."""
    if conn.execute("SELECT 1 FROM department_alerts WHERE id=? AND company_id=?", (alert_id, company_id)).fetchone():
        conn.execute("DELETE FROM notifications WHERE alert_id=?", (alert_id,))
        conn.execute("DELETE FROM department_alerts WHERE id=? AND company_id=?", (alert_id, company_id))
