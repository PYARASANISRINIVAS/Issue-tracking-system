"""Companies: one app, many customer companies, kept apart in one database.

Every company has its own users, issues, departments and categories, SLA targets, common-issue
rules, department alerts and department records (assets, rooms, ...). Rows carry company_id and
every query filters by the signed-in user's company; a user without a company sees nothing.
The application owner (role 'superadmin', no company) adds companies and their managers.

The first start after this change moves everything that exists into company 1 ("Team Acxelin"),
except managers the owner created from an access request: they get a company of their own,
named as in their request."""

FIRST_COMPANY = "Team Acxelin"
NOW = "strftime('%Y-%m-%d %H:%M:%S','now')"

# Tables whose rows belong to one company.
OWNED = ("users", "issues", "taxonomy_items", "common_issues", "department_alerts",
         "assets", "spare_parts", "rooms", "facility_inventory", "vendor_contracts")


def _cols(conn, table):
    return {r["name"] for r in conn.execute(f"PRAGMA table_info({table})")}


def _add(conn, table, column, kind="INTEGER"):
    if column not in _cols(conn, table):
        conn.execute(f"ALTER TABLE {table} ADD COLUMN {column} {kind}")


def create_tables(conn):
    conn.execute("""
        CREATE TABLE IF NOT EXISTS companies (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            name TEXT NOT NULL COLLATE NOCASE,
            active INTEGER NOT NULL DEFAULT 1,       -- 0: switched off by the owner, nobody can sign in
            created_by TEXT,
            created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
            deleted_at TEXT                          -- deleted by the owner: hidden, nobody can sign in
        )""")
    conn.execute("CREATE TABLE IF NOT EXISTS app_meta (key TEXT PRIMARY KEY, value TEXT)")


def migrate(conn):
    """Adds company_id where it's needed and moves old data into companies. Safe to run on every start."""
    create_tables(conn)
    for t in OWNED:
        _add(conn, t, "company_id")
    _add(conn, "access_requests", "company_id")
    conn.execute("CREATE INDEX IF NOT EXISTS idx_issues_company ON issues (company_id, department)")
    conn.execute("CREATE INDEX IF NOT EXISTS idx_users_company ON users (company_id, role)")
    conn.execute("CREATE INDEX IF NOT EXISTS taxonomy_items_company ON taxonomy_items (company_id, department, position)")

    # Tables keyed by department or priority alone: rebuilt once with the company in the key.
    if "company_id" not in _cols(conn, "departments"):
        conn.executescript("""
            ALTER TABLE departments RENAME TO departments_old;
            CREATE TABLE departments (
                company_id INTEGER NOT NULL,
                name TEXT NOT NULL COLLATE NOCASE,
                active INTEGER NOT NULL DEFAULT 1,
                created_at TEXT DEFAULT CURRENT_TIMESTAMP,
                PRIMARY KEY (company_id, name)
            );
            INSERT INTO departments (company_id, name, active, created_at)
                SELECT 1, name, active, created_at FROM departments_old;
            DROP TABLE departments_old;""")
    if "company_id" not in _cols(conn, "sla_targets"):
        conn.executescript("""
            ALTER TABLE sla_targets RENAME TO sla_targets_old;
            CREATE TABLE sla_targets (
                company_id INTEGER NOT NULL,
                priority TEXT NOT NULL,
                response_minutes INTEGER NOT NULL,
                resolve_minutes INTEGER NOT NULL,
                PRIMARY KEY (company_id, priority)
            );
            INSERT INTO sla_targets SELECT 1, priority, response_minutes, resolve_minutes FROM sla_targets_old;
            DROP TABLE sla_targets_old;""")
    if "company_id" not in _cols(conn, "common_issue_rules"):
        conn.executescript("""
            ALTER TABLE common_issue_rules RENAME TO common_issue_rules_old;
            CREATE TABLE common_issue_rules (
                company_id INTEGER NOT NULL,
                department TEXT NOT NULL,
                threshold INTEGER NOT NULL,
                hours INTEGER NOT NULL,
                enabled INTEGER NOT NULL DEFAULT 1,
                updated_by TEXT,
                updated_at TEXT DEFAULT CURRENT_TIMESTAMP,
                PRIMARY KEY (company_id, department)
            );
            INSERT INTO common_issue_rules
                SELECT 1, department, threshold, hours, enabled, updated_by, updated_at FROM common_issue_rules_old;
            DROP TABLE common_issue_rules_old;""")

    if conn.execute("SELECT 1 FROM app_meta WHERE key='companies_migrated'").fetchone():
        return
    # First start with companies: everything so far belongs to company 1.
    if not conn.execute("SELECT 1 FROM companies WHERE id=1").fetchone():
        conn.execute("INSERT INTO companies (id, name, created_by) VALUES (1, ?, 'migration')", (FIRST_COMPANY,))
    if not conn.execute("SELECT 1 FROM departments WHERE company_id=1").fetchone():
        import taxonomy
        taxonomy.seed_company(conn, 1)   # a new, empty database
    for t in OWNED:
        where = "company_id IS NULL" + (" AND role != 'superadmin'" if t == "users" else "")
        conn.execute(f"UPDATE {t} SET company_id=1 WHERE {where}")
    conn.execute("UPDATE departments SET company_id=1 WHERE company_id IS NULL")
    # Managers the owner already added from an access request run their own company.
    for r in conn.execute("SELECT id, company, created_username FROM access_requests "
                          "WHERE created_username IS NOT NULL AND company_id IS NULL").fetchall():
        u = conn.execute("SELECT id, role FROM users WHERE username=?", (r["created_username"],)).fetchone()
        if not u or u["role"] != "manager":
            continue
        cid = create(conn, r["company"], "migration")
        conn.execute("UPDATE users SET company_id=? WHERE id=?", (cid, u["id"]))
        conn.execute("UPDATE access_requests SET company_id=? WHERE id=?", (cid, r["id"]))
    conn.execute("INSERT INTO app_meta (key, value) VALUES ('companies_migrated', ?)",
                 (conn.execute(f"SELECT {NOW}").fetchone()[0],))


def create(conn, name, actor):
    """A new company with the standard departments and their categories. Returns its id."""
    import taxonomy
    cur = conn.execute("INSERT INTO companies (name, created_by) VALUES (?,?)", (" ".join(name.split()), actor))
    taxonomy.seed_company(conn, cur.lastrowid)
    return cur.lastrowid


def name_taken(conn, name, except_id=None):
    return bool(conn.execute("SELECT 1 FROM companies WHERE name=? AND deleted_at IS NULL AND id IS NOT ?",
                             (" ".join(name.split()), except_id)).fetchone())


def get(conn, company_id):
    return conn.execute("SELECT * FROM companies WHERE id=? AND deleted_at IS NULL", (company_id,)).fetchone()


def usable(conn, company_id):
    """A company whose people may sign in: exists, not deleted, switched on."""
    c = get(conn, company_id) if company_id else None
    return bool(c and c["active"])


def listing(conn):
    out = []
    for c in conn.execute("SELECT * FROM companies WHERE deleted_at IS NULL ORDER BY id").fetchall():
        cid = c["id"]
        n = lambda sql: conn.execute(sql, (cid,)).fetchone()[0]   # noqa: E731
        out.append({"id": cid, "name": c["name"], "active": bool(c["active"]), "created_at": c["created_at"],
                    "teams_tenant_id": c["teams_tenant_id"] if "teams_tenant_id" in c.keys() else None,
                    "managers": [dict(r) for r in conn.execute(
                        "SELECT id, username, email, mobile FROM users WHERE company_id=? AND role='manager' "
                        "AND deleted_at IS NULL ORDER BY id", (cid,))],
                    "users": n("SELECT COUNT(*) FROM users WHERE company_id=? AND deleted_at IS NULL"),
                    "issues": n("SELECT COUNT(*) FROM issues WHERE company_id=?"),
                    "open_issues": n("SELECT COUNT(*) FROM issues WHERE company_id=? AND status IN "
                                     "('Open','Acknowledged','Working','Reopened')")})
    return out


def set_active(conn, company_id, active):
    conn.execute("UPDATE companies SET active=? WHERE id=?", (1 if active else 0, company_id))


def delete(conn, company_id):
    """Soft delete: the company is hidden and nobody in it can sign in. Its data is kept."""
    conn.execute(f"UPDATE companies SET deleted_at={NOW}, active=0 WHERE id=?", (company_id,))
