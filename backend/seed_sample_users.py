"""Sample users for trying the app: managers, two agents per active department, and employees.

Run from the backend folder:   python seed_sample_users.py
Then fill their company records: python seed_department_data.py
Existing users are left alone; a username that is already taken is skipped. Creates no issues.
All sample users share SAMPLE_PASSWORD."""
from auth import hash_password
from database import get_db, init_db

SAMPLE_PASSWORD = "Welcome@2026"

MANAGERS = [("priya.manager", "9800000001")]

# Two agents for each department: (username, department, mobile)
AGENTS = [
    ("ravi.it", "IT", "9800000011"), ("neha.it", "IT", "9800000012"),
    ("anita.hr", "HR", "9800000021"), ("kiran.hr", "HR", "9800000022"),
    ("suresh.admin", "Administration", "9800000031"), ("lakshmi.admin", "Administration", "9800000032"),
    ("vikram.ops", "Operations", "9800000041"), ("meena.ops", "Operations", "9800000042"),
    ("arjun.finance", "Finance", "9800000051"), ("divya.finance", "Finance", "9800000052"),
]

EMPLOYEES = [
    ("rahul.k", "9800000101"), ("sneha.r", "9800000102"), ("amit.s", "9800000103"),
    ("pooja.m", "9800000104"), ("karthik.v", "9800000105"), ("fatima.a", "9800000106"),
    ("rohan.d", "9800000107"), ("swathi.p", "9800000108"),
]


def seed(conn):
    active = {r["name"] for r in conn.execute("SELECT name FROM departments WHERE active=1")}
    rows = [(u, "manager", None, m) for u, m in MANAGERS]
    rows += [(u, "agent", d, m) for u, d, m in AGENTS if d in active]
    rows += [(u, "employee", None, m) for u, m in EMPLOYEES]
    hashed = hash_password(SAMPLE_PASSWORD)
    added, skipped = [], []
    for username, role, dept, mobile in rows:
        if conn.execute("SELECT 1 FROM users WHERE username=?", (username,)).fetchone():
            skipped.append(username)
            continue
        conn.execute("INSERT INTO users (username, password, role, department, email, mobile) VALUES (?,?,?,?,?,?)",
                     (username, hashed, role, dept, f"{username}@example.com", mobile))
        added.append((username, role, dept))
    return added, skipped


if __name__ == "__main__":
    init_db()
    conn = get_db()
    added, skipped = seed(conn)
    conn.commit()
    conn.close()
    for u, role, dept in added:
        print(f"added  {u:16} {role:9} {dept or ''}")
    if skipped:
        print("skipped (already exist):", ", ".join(skipped))
    print(f"{len(added)} users added. Password for all of them: {SAMPLE_PASSWORD}")
