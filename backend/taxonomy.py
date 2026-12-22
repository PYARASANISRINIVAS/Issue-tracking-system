"""Departments, categories and sub-categories (from the design doc, page 3).

Each company has its own departments and categories (company_id on every row).
Which departments exist is decided by the company's managers on the admin page and kept in
the `departments` table. The five below are put there on first start, with
their categories; a department a manager adds gets the single category "Other".
Categories and sub-categories live in the `taxonomy_items` table and managers can
change them for any department (Admin > Departments > Categories). Every department
keeps a category "Other". Existing issues keep the names they were raised with.
A removed department stays in the table, switched off: it takes no new issues,
agents or routing, and its existing issues stay where they are.

current() is the single source of truth: the chatbot may only choose from it,
and the backend rejects issues that don't match.
"""
from typing import Literal

from pydantic import create_model

from database import get_db

BUILTIN = {
    "IT": {
        "Hardware": ["Laptop / Desktop", "Monitor", "Keyboard / Mouse", "Other hardware"],
        "Software": ["Application crash", "Installation / update", "Licence", "Other software"],
        "Access & Login": ["Password reset", "Account locked", "Permissions"],
        "Network": ["Internet / Wi-Fi", "VPN"],
        "Email": ["Cannot send / receive", "Mailbox / calendar"],
        "Security": ["Phishing / suspicious email", "Lost or stolen device", "Malware / virus"],
        "Other": [],
    },
    "HR": {
        "Attendance": ["Missed punch", "Wrong attendance record", "Work from home approval"],
        "Leave": ["Leave balance", "Leave approval", "Leave policy"],
        "Payslips": ["Payslip not available", "Wrong payslip details", "Tax declaration"],
        "Grievance": ["Workplace conflict", "Harassment", "Concern about a manager"],
        "Onboarding / Exit": ["Joining documents", "Induction", "Exit / full and final", "Experience letter"],
        "Policy": ["Work from home policy", "Travel policy", "Code of conduct"],
        "Other": [],
    },
    "Administration": {
        "Power / Lighting": ["Power outage", "Lights not working", "Socket / plug point"],
        "AC / Heating": ["Too hot", "Too cold", "AC not working", "Noise / water leak"],
        "Printers": ["Paper jam", "Toner / ink", "Not printing", "Scanner"],
        "Furniture": ["Chair", "Desk", "Storage / locker"],
        "Cleaning": ["Washroom", "Desk area", "Pantry", "Pest control"],
        "ID / Access Cards": ["Card not working", "Lost card", "New card", "Access to a floor"],
        "Supplies": ["Stationery", "Pantry supplies", "First aid"],
        "Other": [],
    },
    "Operations": {
        "Task Delays": ["Waiting on another team", "Approval pending", "System downtime"],
        "Process Clarity": ["Missing SOP / checklist", "Unclear ownership", "Process change"],
        "Resource Availability": ["Equipment", "Staffing", "Meeting rooms"],
        "Vendor / Delivery": ["Late delivery", "Missed pickup", "Wrong / damaged items"],
        "Handovers": ["Shift handover", "Project handover"],
        "Other": [],
    },
    "Finance": {
        "Salary Discrepancy": ["Salary not received", "Wrong amount", "Overtime missing", "Deductions"],
        "Reimbursements": ["Travel", "Medical", "Internet / phone", "Claim status"],
        "Billing / Invoices": ["Duplicate invoice", "Wrong amount", "Missing invoice"],
        "Advances": ["Salary advance", "Travel advance"],
        "Tax": ["Form 16", "TDS", "Investment proofs"],
        "Vendor Payments": ["Payment delayed", "Payment status", "Bank details change"],
        "Other": [],
    },
}

NEW_DEPARTMENT_CATEGORIES = {"Other": []}

# Issues in these departments are never shown to other employees,
# not even as a duplicate hint.
SENSITIVE_DEPARTMENTS = {"HR", "Finance"}


MAX_CATEGORIES, MAX_SUBS, MAX_NAME = 30, 30, 60


def create_table(conn):
    conn.execute("""
        CREATE TABLE IF NOT EXISTS taxonomy_items (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            department TEXT NOT NULL COLLATE NOCASE,
            category TEXT NOT NULL,
            sub_category TEXT,             -- NULL: the row is the category itself
            position INTEGER NOT NULL DEFAULT 0,
            company_id INTEGER
        )
    """)


def seed_company(conn, company_id):
    """A new company starts with the built-in departments and their categories."""
    conn.executemany("INSERT OR IGNORE INTO departments (company_id, name) VALUES (?,?)",
                     [(company_id, n) for n in BUILTIN])
    for r in conn.execute("SELECT name FROM departments WHERE company_id=?", (company_id,)).fetchall():
        ensure_categories(conn, company_id, r["name"])


def ensure_categories(conn, company_id, department):
    """A department with no categories yet gets its starting ones."""
    if conn.execute("SELECT 1 FROM taxonomy_items WHERE company_id=? AND department=? LIMIT 1",
                    (company_id, department)).fetchone():
        return
    _write(conn, company_id, department, BUILTIN.get(department, NEW_DEPARTMENT_CATEGORIES))


def _write(conn, company_id, department, cats):
    conn.execute("DELETE FROM taxonomy_items WHERE company_id=? AND department=?", (company_id, department))
    pos = 0
    for cat, subs in cats.items():
        conn.execute("INSERT INTO taxonomy_items (company_id, department, category, sub_category, position) "
                     "VALUES (?,?,?,NULL,?)", (company_id, department, cat, pos)); pos += 1
        for s in subs:
            conn.execute("INSERT INTO taxonomy_items (company_id, department, category, sub_category, position) "
                         "VALUES (?,?,?,?,?)", (company_id, department, cat, s, pos)); pos += 1


def _read(conn, company_id, department):
    cats = {}
    for r in conn.execute("SELECT category, sub_category FROM taxonomy_items WHERE company_id=? AND department=? "
                          "ORDER BY position, id", (company_id, department)).fetchall():
        cats.setdefault(r["category"], [])
        if r["sub_category"]:
            cats[r["category"]].append(r["sub_category"])
    return cats or dict(BUILTIN.get(department, NEW_DEPARTMENT_CATEGORIES))


def clean(cats):
    """Checks a {category: [sub-categories]} a manager sends. Returns the tidy version or raises ValueError."""
    if not isinstance(cats, dict) or not cats:
        raise ValueError("Give at least one category.")
    out, seen = {}, set()
    for cat, subs in cats.items():
        cat = " ".join(str(cat).split())
        if not cat or len(cat) > MAX_NAME:
            raise ValueError(f"Category names must be 1 to {MAX_NAME} characters.")
        if cat.lower() in seen:
            raise ValueError(f'The category "{cat}" is there twice.')
        seen.add(cat.lower())
        names, sub_seen = [], set()
        for s in subs or []:
            s = " ".join(str(s).split())
            if not s or len(s) > MAX_NAME:
                raise ValueError(f"Sub-category names must be 1 to {MAX_NAME} characters.")
            if s.lower() in sub_seen:
                raise ValueError(f'"{s}" is in {cat} twice.')
            sub_seen.add(s.lower()); names.append(s)
        if len(names) > MAX_SUBS:
            raise ValueError(f"{cat}: at most {MAX_SUBS} sub-categories.")
        out[cat] = names
    if len(out) > MAX_CATEGORIES:
        raise ValueError(f"At most {MAX_CATEGORIES} categories.")
    if "other" not in seen:
        out["Other"] = []   # always kept: the place for anything that fits nowhere else
    return out


def save(conn, company_id, department, cats):
    _write(conn, company_id, department, clean(cats))


def current(company_id):
    """A company's departments that are switched on, each with its categories, in a stable order.
    No company (or an unknown one): no departments."""
    if not company_id:
        return {}
    conn = get_db()
    try:
        names = [r["name"] for r in conn.execute(
            "SELECT name FROM departments WHERE company_id=? AND active=1 ORDER BY created_at, rowid",
            (company_id,)).fetchall()]
        builtin_first = [n for n in BUILTIN if n in names] + [n for n in names if n not in BUILTIN]
        return {n: _read(conn, company_id, n) for n in builtin_first}
    finally:
        conn.close()


def departments(company_id):
    return list(current(company_id))


def categories_of(company_id, department):
    """Categories of any of the company's departments, also a removed one (its old issues keep it)."""
    conn = get_db()
    try:
        return _read(conn, company_id, department)
    finally:
        conn.close()


def match(cats, category, sub_category):
    """The exact names for what the model chose, ignoring case and spacing; (None, None) if unknown."""
    norm = lambda s: " ".join((s or "").split()).lower()
    cat = next((c for c in cats if norm(c) == norm(category)), None)
    if not cat:
        return None, None
    sub = next((s for s in cats[cat] if norm(s) == norm(sub_category)), None) if sub_category else None
    return cat, sub


def is_valid(company_id, department, category=None, sub_category=None, tax=None):
    cats = (tax if tax is not None else current(company_id)).get(department)
    if cats is None:
        return False
    if category is None:
        return sub_category is None
    if category not in cats:
        return False
    if sub_category is None:
        return True
    return sub_category in cats[category]


def as_prompt_text(tax):
    """The taxonomy (from current(company_id)) as compact text for the model's instructions."""
    lines = []
    for dept, cats in tax.items():
        parts = []
        for cat, subs in cats.items():
            parts.append(f"{cat} [{', '.join(subs)}]" if subs else cat)
        lines.append(f"- {dept}: " + "; ".join(parts))
    return "\n".join(lines)


def with_departments(schema, field, names):
    """A copy of `schema` whose `field` may only be one of `names`, so the model's
    structured output can't name a department that is switched off."""
    return create_model(schema.__name__, __base__=schema, **{field: (Literal[tuple(names)], ...)})
