"""The application owner (role 'superadmin'): adds managers and keeps the log of access requests.

Access requests come from the login page ("Request access"): someone asks for manager sign-in
details and says why. They are only logged here; nothing is sent and no account is made until
the owner adds the manager by hand (optionally linking the request it answers)."""

NOW = "strftime('%Y-%m-%d %H:%M:%S','now')"
MAX_PER_EMAIL_PER_DAY = 3
MAX_PER_HOUR = 30


def init(conn):
    conn.execute("""
        CREATE TABLE IF NOT EXISTS access_requests (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            full_name TEXT NOT NULL,
            company TEXT NOT NULL,
            email TEXT NOT NULL,
            phone TEXT,
            job_title TEXT,
            need TEXT NOT NULL,
            status TEXT NOT NULL DEFAULT 'New',      -- New / Account created
            handled_by TEXT,
            handled_at TEXT,
            created_username TEXT,
            created_at TEXT NOT NULL
        )""")


def too_many(conn, email):
    """A simple guard for a public form: a few per email per day, and a cap per hour overall."""
    mine = conn.execute("SELECT COUNT(*) FROM access_requests WHERE lower(email)=? "
                        "AND created_at >= datetime('now','-1 day')", (email,)).fetchone()[0]
    hour = conn.execute("SELECT COUNT(*) FROM access_requests WHERE created_at >= datetime('now','-1 hour')"
                        ).fetchone()[0]
    return mine >= MAX_PER_EMAIL_PER_DAY or hour >= MAX_PER_HOUR


def add_request(conn, d):
    cur = conn.execute(
        f"INSERT INTO access_requests (full_name, company, email, phone, job_title, need, created_at) "
        f"VALUES (?,?,?,?,?,?,{NOW})",
        (d["full_name"], d["company"], d["email"], d.get("phone"), d.get("job_title"), d["need"]))
    return cur.lastrowid


def requests(conn):
    return [dict(r) for r in conn.execute(
        "SELECT r.*, c.name AS company_name FROM access_requests r LEFT JOIN companies c ON c.id = r.company_id "
        "ORDER BY r.id DESC LIMIT 500")]


def mark_done(conn, request_id, owner, username, company_id=None):
    conn.execute(f"UPDATE access_requests SET status='Account created', handled_by=?, handled_at={NOW}, "
                 "created_username=?, company_id=? WHERE id=?", (owner, username, company_id, request_id))


def managers(conn):
    """Every company's managers, with the company name (deleted companies left out)."""
    return [dict(r) for r in conn.execute(
        "SELECT u.id, u.username, u.email, u.mobile, u.company_id, c.name AS company, c.active AS company_active "
        "FROM users u JOIN companies c ON c.id = u.company_id "
        "WHERE u.role='manager' AND u.deleted_at IS NULL AND c.deleted_at IS NULL ORDER BY c.name, u.id")]
