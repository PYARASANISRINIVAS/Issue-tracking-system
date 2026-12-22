"""The manager's side of the department assistant: the team, one person, the SLA and recent updates.

Everything here only reads, and only inside the manager's own company. Changes (assigning,
marking someone away) are buttons in the chat that call the app's normal endpoints."""
import re
from datetime import timedelta

import sla

OPEN = ("Open", "Acknowledged", "Working", "Reopened")
DONE = ("Resolved", "Closed")


def agents(conn, cid, department=None):
    """The company's agents, with their full names where known."""
    q = ("SELECT u.id, u.username, u.department, COALESCE(u.available, 1) AS available, p.full_name "
         "FROM users u LEFT JOIN employee_profiles p ON p.username = u.username "
         "WHERE u.company_id=? AND u.role='agent' AND u.deleted_at IS NULL")
    args = [cid]
    if department:
        q += " AND u.department=?"
        args.append(department)
    return [dict(r) for r in conn.execute(q + " ORDER BY u.department, u.username", args)]


def find_people(conn, cid, name):
    """Agents whose username or full name matches the words given ('ravi', 'priya k'), best first."""
    want = (name or "").lower().strip().lstrip("@")
    if not want:
        return []
    exact, part = [], []
    words = re.findall(r"[a-z0-9]+", want)
    for a in agents(conn, cid):
        names = [a["username"].lower(), (a["full_name"] or "").lower()]
        if want in names:
            exact.append(a)
        elif words and all(any(w in n for n in names) for w in words):
            part.append(a)
    return exact or part


def _sla_flags(row):
    """(response status, resolve status, overdue now)"""
    s = sla.state(row)
    if not s:
        return None, None, False
    rs, rv = s["response"]["status"], s["resolve"]["status"]
    return rs, rv, "overdue" in (rs, rv)


def _pct(met, done):
    return round(100 * met / done) if done else None


def _met(rows):
    """SLA met % for response and resolve, counting open-and-late as missed already."""
    out = {"response_met": 0, "response_done": 0, "resolve_met": 0, "resolve_done": 0}
    for r in rows:
        s = sla.state(r)
        if not s:
            continue
        for clock in ("response", "resolve"):
            st = s[clock]["status"]
            if st in ("met", "met_late", "overdue"):
                out[f"{clock}_done"] += 1
                out[f"{clock}_met"] += st == "met"
    return {"response_pct": _pct(out["response_met"], out["response_done"]),
            "resolve_pct": _pct(out["resolve_met"], out["resolve_done"]),
            "measured": out["resolve_done"]}


def _hours(a, b):
    from agent_bot import _parse_time
    x, y = _parse_time(a), _parse_time(b)
    return (y - x).total_seconds() / 3600 if x and y else None


def person(conn, cid, username, days=30):
    """One agent's numbers: work now, results over `days`, SLA met %, and their open issues."""
    from agent_bot import card, _sort_key
    a = conn.execute("SELECT u.id, u.username, u.department, COALESCE(u.available, 1) AS available, p.full_name "
                     "FROM users u LEFT JOIN employee_profiles p ON p.username=u.username "
                     "WHERE u.username=? AND u.company_id=? AND u.role='agent' AND u.deleted_at IS NULL",
                     (username, cid)).fetchone()
    if not a:
        return None
    since = f"-{max(1, min(int(days or 30), 365))} days"
    open_rows = conn.execute("SELECT * FROM issues WHERE company_id=? AND assigned_to=? AND status IN (?,?,?,?)",
                             (cid, username, *OPEN)).fetchall()
    period = conn.execute("SELECT * FROM issues WHERE company_id=? AND assigned_to=? AND created_at >= datetime('now', ?)",
                          (cid, username, since)).fetchall()
    done = conn.execute("SELECT created_at, resolved_at FROM issues WHERE company_id=? AND assigned_to=? "
                        "AND status IN ('Resolved','Closed') AND resolved_at >= datetime('now', ?)",
                        (cid, username, since)).fetchall()
    fix = [h for h in (_hours(r["created_at"], r["resolved_at"]) for r in done) if h is not None]
    reopened = conn.execute("SELECT COUNT(DISTINCT a.issue_id) FROM activity a JOIN issues i ON i.id=a.issue_id "
                            "WHERE i.company_id=? AND i.assigned_to=? AND a.action='reopened' "
                            "AND a.created_at >= datetime('now', ?)", (cid, username, since)).fetchone()[0]
    cards = sorted((card(r) for r in open_rows), key=_sort_key)
    met = _met(period)
    return {"id": a["id"], "username": a["username"], "full_name": a["full_name"], "department": a["department"],
            "available": bool(a["available"]), "days": int(since.split()[0][1:]),
            "open": len(cards), "overdue": sum(c["sla"] == "overdue" for c in cards),
            "due_soon": sum(c["sla"] == "due_soon" for c in cards),
            "urgent_open": sum(c["priority"] == "Urgent" for c in cards),
            "assigned_in_period": len(period), "resolved_in_period": len(done),
            "avg_fix_hours": round(sum(fix) / len(fix), 1) if fix else None,
            "response_pct": met["response_pct"], "resolve_pct": met["resolve_pct"], "reopened": reopened,
            "issues": cards[:10]}


def team(conn, cid, department=None):
    """Workload per agent right now, plus how many issues wait with nobody, per department."""
    from agent_bot import card
    rows = conn.execute("SELECT * FROM issues WHERE company_id=? AND status IN (?,?,?,?)", (cid, *OPEN)).fetchall()
    cards = [card(r) for r in rows if not department or r["department"] == department]
    week = {r[0]: r[1] for r in conn.execute(
        "SELECT assigned_to, COUNT(*) FROM issues WHERE company_id=? AND status IN ('Resolved','Closed') "
        "AND resolved_at >= datetime('now','-7 days') GROUP BY assigned_to", (cid,))}
    people = []
    for a in agents(conn, cid, department):
        mine = [c for c in cards if c["assigned_to"] == a["username"]]
        people.append({"id": a["id"], "username": a["username"], "full_name": a["full_name"],
                       "department": a["department"], "available": bool(a["available"]), "open": len(mine),
                       "overdue": sum(c["sla"] == "overdue" for c in mine),
                       "urgent": sum(c["priority"] == "Urgent" for c in mine),
                       "resolved_7_days": week.get(a["username"], 0)})
    people.sort(key=lambda p: (p["department"] or "", -p["open"], p["username"]))
    waiting = {}
    for c in cards:
        if not c["assigned_to"]:
            waiting[c["department"]] = waiting.get(c["department"], 0) + 1
    return {"department": department, "people": people, "unassigned": waiting,
            "open_total": len(cards), "overdue_total": sum(c["sla"] == "overdue" for c in cards)}


def sla_summary(conn, cid, days=30, department=None):
    """SLA met % overall, per department and per agent, plus what is late or nearly late now."""
    from agent_bot import card
    since = f"-{max(1, min(int(days or 30), 365))} days"
    q = "SELECT * FROM issues WHERE company_id=? AND created_at >= datetime('now', ?) AND resolve_due_at IS NOT NULL"
    args = [cid, since]
    if department:
        q += " AND department=?"
        args.append(department)
    rows = conn.execute(q, args).fetchall()

    def grouped(key):
        groups = {}
        for r in rows:
            groups.setdefault(r[key] or "Not assigned", []).append(r)
        out = [{"name": k, "issues": len(v), **_met(v), "overdue": sum(_sla_flags(r)[2] for r in v
                                                                        if r["status"] in OPEN)}
               for k, v in groups.items()]
        return sorted(out, key=lambda g: (g["resolve_pct"] if g["resolve_pct"] is not None else 101, g["name"]))

    q2 = "SELECT * FROM issues WHERE company_id=? AND status IN (?,?,?,?)"
    args2 = [cid, *OPEN]
    if department:
        q2 += " AND department=?"
        args2.append(department)
    live = [card(r) for r in conn.execute(q2, args2).fetchall()]
    return {"days": int(since.split()[0][1:]), "department": department, "issues": len(rows), **_met(rows),
            "overdue_now": sum(c["sla"] == "overdue" for c in live),
            "due_soon_now": sum(c["sla"] == "due_soon" for c in live),
            "by_department": grouped("department") if not department else [],
            "by_agent": grouped("assigned_to")}


ACTION_WORDS = {"created": "raised", "status_changed": "status changed", "assigned": "assigned", "routed": "moved",
                "reopened": "reopened", "withdrawn": "withdrawn", "comment": "comment", "acknowledged": "me too"}


def updates(conn, cid, since_utc, until_utc=None, issue_ids=None, department=None, limit=30):
    """What happened to issues in a period: status changes, assignments, moves, notes. Newest first."""
    q = ("SELECT a.issue_id, a.actor, a.action, a.from_status, a.to_status, a.note, a.created_at, i.title, "
         "i.status, i.department FROM activity a JOIN issues i ON i.id = a.issue_id "
         "WHERE i.company_id=? AND a.created_at >= ?")
    args = [cid, since_utc]
    if until_utc:
        q += " AND a.created_at < ?"
        args.append(until_utc)
    if issue_ids:
        q += " AND a.issue_id IN ({})".format(",".join("?" * len(issue_ids)))
        args += list(issue_ids)
    if department:
        q += " AND i.department=?"
        args.append(department)
    rows = [dict(r) for r in conn.execute(q + " ORDER BY a.created_at DESC, a.id DESC LIMIT ?", (*args, limit))]
    for r in rows:
        r["what"] = ACTION_WORDS.get(r["action"], r["action"].replace("_", " "))
        r["note"] = (r["note"] or "")[:200]
    return rows


def window(days_pair, tz):
    """(from, to) in UTC text for a pair of local days, or the last 24 hours without one."""
    from datetime import datetime
    from agent_bot import _now
    if not days_pair:
        return (_now() - timedelta(hours=24)).strftime("%Y-%m-%d %H:%M:%S"), None
    a = datetime.combine(days_pair[0], datetime.min.time()) - timedelta(minutes=tz)
    b = datetime.combine(days_pair[1] + timedelta(days=1), datetime.min.time()) - timedelta(minutes=tz)
    return a.strftime("%Y-%m-%d %H:%M:%S"), b.strftime("%Y-%m-%d %H:%M:%S")


def context(conn, cid):
    """The team for the LLM, so names in a message can be matched: one short line per agent."""
    t = team(conn, cid)
    return [f"{p['username']}{' (' + p['full_name'] + ')' if p['full_name'] else ''}|{p['department']}"
            f"{'|AWAY' if not p['available'] else ''}" for p in t["people"]][:60], t["unassigned"]
