"""Service Level Agreement (SLA): how fast an issue must be answered and fixed.

Every issue gets two deadlines from its priority (table sla_targets):
  * response: an agent must act on it (acknowledge, start working or resolve);
  * resolve:  it must be resolved.

The clocks run 24/7 in UTC. The resolve clock stops at Resolved and restarts from zero
when the issue is reopened. Each deadline has a warning point at 80% of its time.

Two entry points:
  * on_event(): called by store.log() for every change to an issue, so no endpoint can
    forget to keep the deadlines up to date;
  * check(): called every minute by the background worker. It sends the 80% warnings and
    the breach notices, each once, through store.log(), so they are in the issue's
    history and reach the bell and email like any other change.
"""
import logging

import notify

log = logging.getLogger(__name__)

STOPPED = ("Resolved", "Closed", "Withdrawn")   # the clocks don't run in these states
WARN_AT = 0.8                                     # warn when 80% of the time is used
SYSTEM = "SLA"                                    # the actor shown for SLA events

DEFAULT_TARGETS = {"Urgent": (60, 240), "High": (240, 1440), "Medium": (480, 4320), "Low": (1440, 7200)}
_NOW = "strftime('%Y-%m-%d %H:%M:%S','now')"


def targets(conn, company_id):
    """A company's {priority: (response_minutes, resolve_minutes)}; defaults where it set none."""
    rows = conn.execute("SELECT priority, response_minutes, resolve_minutes FROM sla_targets WHERE company_id=?",
                        (company_id,)).fetchall()
    found = {r["priority"]: (r["response_minutes"], r["resolve_minutes"]) for r in rows}
    return {p: found.get(p, d) for p, d in DEFAULT_TARGETS.items()}


def _minutes(conn, company_id, priority):
    return targets(conn, company_id).get(priority or "Medium", DEFAULT_TARGETS["Medium"])


def _set_response(conn, issue_id, start_sql, minutes):
    conn.execute(f"UPDATE issues SET response_due_at = datetime({start_sql}, '+{int(minutes)} minutes'), "
                 f"response_warn_at = datetime({start_sql}, '+{int(minutes * WARN_AT)} minutes') WHERE id=?",
                 (issue_id,))


def _set_resolve(conn, issue_id, start_sql, minutes):
    conn.execute(f"UPDATE issues SET resolve_due_at = datetime({start_sql}, '+{int(minutes)} minutes'), "
                 f"resolve_warn_at = datetime({start_sql}, '+{int(minutes * WARN_AT)} minutes') WHERE id=?",
                 (issue_id,))


def on_event(conn, issue_id, action, from_status=None, to_status=None):
    """Keeps the deadlines in step with what just happened to the issue."""
    if action == SYSTEM or action in ("sla_warning", "sla_breached"):
        return
    issue = conn.execute("SELECT company_id, priority, created_at, responded_at, resolved_at FROM issues WHERE id=?",
                         (issue_id,)).fetchone()
    if not issue:
        return
    response_min, resolve_min = _minutes(conn, issue["company_id"], issue["priority"])

    if action == "raised":
        _set_response(conn, issue_id, "created_at", response_min)
        _set_resolve(conn, issue_id, "created_at", resolve_min)

    elif action == "priority_raised":
        # A higher priority shortens the deadlines that are still running, counted
        # from when the issue was raised (as if it had had that priority from the start).
        if not issue["responded_at"]:
            _set_response(conn, issue_id, "created_at", response_min)
        if not issue["resolved_at"]:
            _set_resolve(conn, issue_id, "created_at", resolve_min)

    elif action == "status_changed":
        if not issue["responded_at"] and to_status not in ("Open", "Reopened"):
            # The first time an agent acts: response met, or met late.
            conn.execute(f"UPDATE issues SET responded_at = {_NOW}, "
                         f"response_breached = CASE WHEN {_NOW} > response_due_at THEN 1 ELSE response_breached END "
                         "WHERE id=?", (issue_id,))
        if to_status == "Resolved":
            conn.execute(f"UPDATE issues SET resolved_at = {_NOW}, "
                         f"resolve_breached = CASE WHEN {_NOW} > resolve_due_at THEN 1 ELSE resolve_breached END "
                         "WHERE id=?", (issue_id,))

    elif action == "reopened":
        # The fix didn't hold: a fresh resolve clock from now. The response stays met.
        conn.execute("UPDATE issues SET resolved_at = NULL, resolve_warned = 0, resolve_breached = 0 WHERE id=?",
                     (issue_id,))
        _set_resolve(conn, issue_id, f"{_NOW}", resolve_min)


def check(conn):
    """Sends due warnings and breach notices, once each. Returns how many were sent."""
    import store   # store imports this module through log(); import here to avoid a cycle
    stopped = "(" + ",".join(f"'{s}'" for s in STOPPED) + ")"
    sent = 0
    for clock, done_col in (("response", "responded_at"), ("resolve", "resolved_at")):
        base = f"status NOT IN {stopped} AND {done_col} IS NULL AND {clock}_due_at IS NOT NULL"
        breached = conn.execute(f"SELECT id, {clock}_due_at AS due FROM issues WHERE {base} "
                                f"AND {clock}_breached = 0 AND {clock}_due_at <= {_NOW}").fetchall()
        for row in breached:
            conn.execute(f"UPDATE issues SET {clock}_breached = 1, {clock}_warned = 1 WHERE id=?", (row["id"],))
            store.log(conn, row["id"], SYSTEM, "sla_breached", None, clock,
                      f"The {clock} deadline ({row['due']} UTC) has passed")
            sent += 1
        warned = conn.execute(f"SELECT id, {clock}_due_at AS due FROM issues WHERE {base} "
                              f"AND {clock}_warned = 0 AND {clock}_warn_at <= {_NOW}").fetchall()
        for row in warned:
            conn.execute(f"UPDATE issues SET {clock}_warned = 1 WHERE id=?", (row["id"],))
            store.log(conn, row["id"], SYSTEM, "sla_warning", None, clock,
                      f"The {clock} deadline is {row['due']} UTC")
            sent += 1
    if sent:
        conn.commit()
    return sent


def state(row):
    """The SLA as the screens show it: for each clock, met / met late / running / overdue,
    with its due time. Computed on read, so it's never stale."""
    if not row["resolve_due_at"]:
        return None
    from datetime import datetime, timezone
    now = datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M:%S")
    out = {}
    for clock, done_col in (("response", "responded_at"), ("resolve", "resolved_at")):
        due, done = row[f"{clock}_due_at"], row[done_col]
        stopped = row["status"] in STOPPED and not done
        if done:
            status = "met_late" if done > due else "met"
        elif stopped:
            status = "stopped"
        elif now > due:
            status = "overdue"
        elif now >= row[f"{clock}_warn_at"]:
            status = "due_soon"
        else:
            status = "on_track"
        out[clock] = {"due_at": due, "status": status}
    return out
