"""Company records for the agent's AI hints, per department.

gather(issue) picks the records that fit the issue without any AI call: the
employee's own records for their department (leave, devices, salary, shifts),
plus stock, rooms and vendors whose names match words in the issue. The hints are
then written in ONE AI call that gets the issue and these records together.

Each record is returned whole for the agent's Records panel; for_model() gives the
copy the AI sees, with private columns removed: money amounts, bank digits, serial
numbers and names never leave the server. The requester's username is never sent."""
import datetime
import json
import re

from database import get_db

MAX_ROWS = 15
STOP = set("""a an the of in on at for and or to with is are was were be been it its this that my our we i me
not no can cant can't could would should will do does did has have had from since by as but so very all any
some just also still again today morning evening yesterday please help issue problem working work properly
getting get got when while after before about into than then there their they them he she his her""".split())


def _rows(sql, args=()):
    conn = get_db()
    try:
        return [dict(r) for r in conn.execute(sql, args).fetchall()]
    finally:
        conn.close()


def _stem(word):
    return word[:-1] if len(word) > 3 and word.endswith("s") and not word.endswith("ss") else word


def _terms(text):
    """Words worth matching: 'My chair wheels broke' -> {'chair', 'wheel', 'broke'}."""
    return {_stem(w) for w in re.findall(r"[a-z0-9]+", (text or "").lower()) if w not in STOP and len(w) > 1}


def _match(rows, text, fields, limit=6):
    """Rows whose fields share words with the text, best first. Keeps the best
    matches and those one word behind them, so 'chair wheel' brings the caster set
    and the chairs, not every item that says 'set'."""
    terms = _terms(text)
    scored = []
    for row in rows:
        words = {_stem(w) for w in re.findall(r"[a-z0-9]+", " ".join(str(row.get(f) or "") for f in fields).lower())}
        score = len(terms & words)
        if score:
            scored.append((score, row))
    if not scored:
        return []
    best = max(s for s, _ in scored)
    keep = [(s, r) for s, r in scored if s >= max(1, best - 1)]
    keep.sort(key=lambda x: -x[0])
    return [r for _, r in keep][:limit]


def _days_until(iso):
    if not iso:
        return None
    try:
        return (datetime.date.fromisoformat(iso[:10]) - datetime.date.today()).days
    except ValueError:
        return None


def _stock(row):
    return ("Out of stock" if row["quantity"] <= 0 else
            "Low" if row["quantity"] <= row["reorder_level"] else "In stock")


def _record(kind, title, columns, rows, empty, private=(), money=()):
    """columns: [(key, label)]. private: labels the AI never sees. money: labels shown as amounts."""
    return {
        "tool": kind,
        "title": title,
        "columns": [label for _, label in columns],
        "rows": [[row.get(key) for key, _ in columns] for row in rows[:MAX_ROWS]],
        "empty": empty,
        "private": list(private),
        "money": list(money),
    }


def for_model(record):
    """The record as the AI sees it: rows as dicts, private columns dropped."""
    keep = [i for i, c in enumerate(record["columns"]) if c not in record["private"]]
    rows = [{record["columns"][i]: row[i] for i in keep} for row in record["rows"]]
    return {"source": record["title"], "rows": rows} if rows else \
           {"source": record["title"], "rows": [], "note": record["empty"]}


# ------------------------------------------------------------------ the lookups

def leave_balance(user):
    year = datetime.date.today().year
    rows = _rows("SELECT leave_type, total, used, pending, total - used - pending AS remaining "
                 "FROM leave_balances WHERE username=? AND year=? ORDER BY leave_type", (user, year))
    return _record("leave", f"Leave balance {year}",
                   [("leave_type", "Type"), ("total", "Total"), ("used", "Used"),
                    ("pending", "Pending approval"), ("remaining", "Remaining")],
                   rows, "No leave records for this employee.")


def employee_profile(user):
    rows = _rows("SELECT * FROM employee_profiles WHERE username=?", (user,))
    for r in rows:
        days = -(_days_until(r["join_date"]) or 0)
        r["tenure"] = f"{days // 365} yr {days % 365 // 30} mo"
    return _record("profile", "Employee profile",
                   [("full_name", "Name"), ("team", "Team"), ("job_title", "Job title"), ("manager", "Manager"),
                    ("location", "Location"), ("employment_type", "Employment"), ("join_date", "Joined"),
                    ("tenure", "Tenure")],
                   rows, "No HR profile for this employee.", private=("Name", "Manager"))


def employee_assets(user):
    rows = _rows("SELECT * FROM assets WHERE assigned_to=? ORDER BY asset_type", (user,))
    for r in rows:
        left = _days_until(r["warranty_until"])
        r["warranty"] = ("Unknown" if left is None else
                         f"Expired {-left} days ago" if left < 0 else f"Valid, {left} days left")
    return _record("devices", "Devices assigned to the employee",
                   [("asset_tag", "Asset tag"), ("asset_type", "Type"), ("model", "Model"), ("serial_no", "Serial"),
                    ("warranty_until", "Warranty until"), ("warranty", "Warranty"), ("status", "Status"),
                    ("notes", "Notes")],
                   rows, "No devices are assigned to this employee.", private=("Serial",))


def spare_parts(company_id, user, text):
    """Parts made for the employee's own devices, plus general parts the issue mentions,
    plus loaner laptops when the issue is about a laptop."""
    models = {r["model"] for r in _rows("SELECT model FROM assets WHERE assigned_to=?", (user,))}
    parts = _rows("SELECT * FROM spare_parts WHERE company_id=?", (company_id,))
    for_device = [p for p in parts if any(m.lower() in (p["compatible_with"] or "").lower() for m in models)]
    general = [p for p in parts if p not in for_device]
    rows = _match(for_device, text, ("part_name",), limit=8) or for_device[:8]
    rows += _match(general, text, ("part_name", "compatible_with"), limit=4)
    if "laptop" in _terms(text):
        rows += [{"part_name": f"Loaner laptop {r['asset_tag']}", "compatible_with": r["model"], "quantity": 1,
                  "reorder_level": 0, "location": "IT store"}
                 for r in _rows("SELECT asset_tag, model FROM assets WHERE company_id=? AND status='In store'",
                                (company_id,))]
    for r in rows:
        compat = r["compatible_with"] or ""
        r["fits"] = ("Yes" if any(m.lower() in compat.lower() for m in models) else
                     "Any" if compat.lower().startswith("any") else "No")
        r["stock"] = _stock(r)
    return _record("spare_parts", "Spare parts and loaners",
                   [("part_name", "Part"), ("compatible_with", "Fits"), ("fits", "Fits their device"),
                    ("quantity", "Qty"), ("stock", "Stock"), ("location", "Location")],
                   rows, "No matching spare parts in the IT store.")


def rooms_mentioned(company_id, text):
    """Rooms named in the issue ('meeting room 3', 'pantry')."""
    low = " ".join(re.findall(r"[a-z0-9]+", (text or "").lower()))
    rows = [r for r in _rows("SELECT * FROM rooms WHERE company_id=?", (company_id,))
            if re.search(r"\b" + re.escape(" ".join(re.findall(r"[a-z0-9]+", r["room"].lower()))) + r"\b", low)]
    for r in rows:
        ago = _days_until(r["last_ac_service"])
        r["service_age"] = None if ago is None else f"{-ago} days ago" + (" (overdue)" if -ago > 180 else "")
    return _record("rooms", "Rooms mentioned in the issue",
                   [("room", "Room"), ("floor", "Floor"), ("room_type", "Type"), ("ac_unit", "AC unit"),
                    ("last_ac_service", "Last AC service"), ("service_age", "Serviced"), ("status", "Status"),
                    ("notes", "Notes")],
                   rows, "No room named in the issue.")


def facility_stock(company_id, text):
    rows = _match(_rows("SELECT * FROM facility_inventory WHERE company_id=?", (company_id,)), text, ("item",))
    for r in rows:
        r["stock"] = _stock(r)
    return _record("facility_stock", "Facility stock related to the issue",
                   [("item", "Item"), ("category", "Category"), ("quantity", "Qty"), ("stock", "Stock"),
                    ("location", "Location")],
                   rows, "No facility stock matches the issue.")


# Words in an issue that point to a kind of vendor service.
VENDOR_WORDS = {
    "AC": {"ac", "air", "cooling", "aircon", "hvac", "heating", "hot", "cold", "temperature"},
    "cleaning": {"clean", "cleaning", "dirty", "housekeeping", "dust", "smell", "washroom", "toilet", "garbage"},
    "cab": {"cab", "cabs", "transport", "pickup", "drop", "driver", "shuttle"},
    "electrical": {"power", "electric", "electrical", "ups", "socket", "light", "lights", "fan", "outage"},
    "catering": {"food", "cafeteria", "lunch", "snack", "pantry", "tea", "coffee", "catering", "meal"},
    "security": {"security", "guard", "access", "badge", "card", "gate"},
    "printer": {"printer", "printing", "print", "toner", "scanner"},
    "internet": {"internet", "wifi", "network", "isp", "broadband", "connection"},
}


def vendors_for(company_id, text):
    words = {w for w in re.findall(r"[a-z0-9]+", (text or "").lower())}
    services = [s for s, keys in VENDOR_WORDS.items() if words & keys]
    rows = [r for r in _rows("SELECT * FROM vendor_contracts WHERE company_id=?", (company_id,))
            if any(s.lower() in r["service"].lower() for s in services)]
    for r in rows:
        left = _days_until(r["contract_end"])
        r["contract"] = None if left is None else (f"Ended {-left} days ago" if left < 0 else f"{left} days left")
    return _record("vendors", "Vendors for this kind of issue",
                   [("vendor", "Vendor"), ("service", "Service"), ("contact", "Contact"), ("sla", "SLA"),
                    ("contract_end", "Contract end"), ("contract", "Contract"), ("status", "Status")],
                   rows, "No vendor handles this kind of issue.")


def payroll(user, months=3):
    rows = _rows("SELECT * FROM payroll WHERE username=? ORDER BY month DESC LIMIT ?", (user, months))
    return _record("salary", "Salary payments",
                   [("month", "Month"), ("gross", "Gross"), ("deductions", "Deductions"), ("net", "Net pay"),
                    ("status", "Status"), ("credited_on", "Credited on"), ("bank_last4", "Bank a/c (last 4)"),
                    ("remarks", "Remarks")],
                   rows, "No payroll records for this employee.",
                   private=("Gross", "Deductions", "Net pay", "Bank a/c (last 4)"),
                   money=("Gross", "Deductions", "Net pay"))


def reimbursement_claims(user):
    rows = _rows("SELECT * FROM reimbursements WHERE username=? ORDER BY submitted_on DESC", (user,))
    return _record("claims", "Reimbursement claims",
                   [("claim_type", "Claim"), ("amount", "Amount"), ("submitted_on", "Submitted"),
                    ("status", "Status"), ("remarks", "Remarks")],
                   rows, "No reimbursement claims from this employee.", private=("Amount",), money=("Amount",))


def shifts(user):
    today = datetime.date.today()
    rows = _rows("SELECT * FROM shift_roster WHERE username=? AND shift_date BETWEEN ? AND ? ORDER BY shift_date",
                 (user, (today - datetime.timedelta(days=3)).isoformat(),
                  (today + datetime.timedelta(days=7)).isoformat()))
    for r in rows:
        d = datetime.date.fromisoformat(r["shift_date"])
        r["day"] = d.strftime("%a") + (" (today)" if d == today else "")
    return _record("shifts", "Shift roster (last 3 days, next 7)",
                   [("shift_date", "Date"), ("day", "Day"), ("shift", "Shift"), ("location", "Location")],
                   rows, "No shifts on the roster for this employee.")


# ------------------------------------------------------------------ per department

def gather(issue):
    """The records for this issue's department. No AI involved. The employee's own
    records always come; stock, rooms and vendors only when the issue mentions them."""
    user, dept, cid = issue["raised_by"], issue["department"], issue.get("company_id")   # only this company's stock
    text = f"{issue.get('title') or ''} {issue.get('description') or ''} {issue.get('intake_original') or ''}"
    personal, matched = [], []
    if dept == "HR":
        personal = [leave_balance(user), employee_profile(user)]
        if _terms(text) & {"shift", "roster", "night", "overtime", "schedule", "timing"}:
            personal.append(shifts(user))
    elif dept == "IT":
        personal = [employee_assets(user)]
        matched = [spare_parts(cid, user, text)]
    elif dept == "Administration":
        matched = [rooms_mentioned(cid, text), facility_stock(cid, text), vendors_for(cid, text)]
    elif dept == "Finance":
        personal = [payroll(user), reimbursement_claims(user)]
    elif dept == "Operations":
        personal = [shifts(user), employee_profile(user)]
        matched = [vendors_for(cid, text)]
    # Records matched on the issue's words are only worth showing when something matched.
    return personal + [r for r in matched if r["rows"]]
