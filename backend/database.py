import sqlite3

DB_NAME = "app.db"

def get_db():
    conn = sqlite3.connect(DB_NAME)
    conn.row_factory = sqlite3.Row
    return conn


def get_ro_db():
    """A read-only connection: SQLite itself refuses any write through it (used by the assistants'
    data tools, so even a bug there can't change a record)."""
    import os
    path = os.path.abspath(DB_NAME).replace("\\", "/")
    conn = sqlite3.connect(f"file:{path}?mode=ro", uri=True)
    conn.row_factory = sqlite3.Row
    return conn

def init_db():
    conn = get_db()

    conn.execute("""
        CREATE TABLE IF NOT EXISTS users (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            username TEXT UNIQUE NOT NULL,
            password TEXT NOT NULL,
            role TEXT NOT NULL,
            deleted_at TEXT
        )
    """)

    # Older databases were created without deleted_at; add it in place.
    # Deleted users keep their row so the username stays reserved: issues,
    # comments and activity refer to users by username.
    add_column(conn, "users", "deleted_at", "TEXT")
    # Agents belong to one department and only work that department's issues.
    add_column(conn, "users", "department", "TEXT")
    # Contact email, set by the manager when adding the user.
    add_column(conn, "users", "email", "TEXT")
    add_column(conn, "users", "mobile", "TEXT")
    # Agents only: 1 = takes new issues automatically, 0 = away (set by a manager).
    add_column(conn, "users", "available", "INTEGER NOT NULL DEFAULT 1")

    # One row per person to tell about an issue change (the bell); email_status is
    # 'pending' for changes that are also emailed, then sent / failed / skipped.
    conn.execute("""
        CREATE TABLE IF NOT EXISTS notifications (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            username TEXT NOT NULL,
            issue_id INTEGER NOT NULL,
            action TEXT NOT NULL,
            message TEXT NOT NULL,
            note TEXT,
            email_status TEXT,
            created_at TEXT DEFAULT CURRENT_TIMESTAMP,
            read_at TEXT
        )
    """)
    # Department alerts are notified too: such a row has alert_id and no issue_id. Older
    # databases had issue_id NOT NULL, so that table is rebuilt once, keeping every row.
    cols = {r["name"]: r for r in conn.execute("PRAGMA table_info(notifications)")}
    if cols["issue_id"]["notnull"]:
        conn.executescript("""
            ALTER TABLE notifications RENAME TO notifications_old;
            CREATE TABLE notifications (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                username TEXT NOT NULL,
                issue_id INTEGER,
                alert_id INTEGER,
                action TEXT NOT NULL,
                message TEXT NOT NULL,
                note TEXT,
                email_status TEXT,
                created_at TEXT DEFAULT CURRENT_TIMESTAMP,
                read_at TEXT
            );
            INSERT INTO notifications (id, username, issue_id, action, message, note, email_status, created_at, read_at)
                SELECT id, username, issue_id, action, message, note, email_status, created_at, read_at
                  FROM notifications_old;
            DROP TABLE notifications_old;
        """)
    add_column(conn, "notifications", "alert_id", "INTEGER")
    add_column(conn, "notifications", "to_status", "TEXT")   # the status at the time, for the email
    conn.execute("CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications (username, read_at)")

    # Alerts a department posts for everyone ("Wi-Fi will not work today"). Times are UTC,
    # 'YYYY-MM-DD HH:MM:SS' like CURRENT_TIMESTAMP; no ends_at means active until deleted.
    conn.execute("""
        CREATE TABLE IF NOT EXISTS department_alerts (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            department TEXT NOT NULL,
            title TEXT NOT NULL,
            message TEXT,
            starts_at TEXT NOT NULL,
            ends_at TEXT,
            created_by TEXT NOT NULL,
            created_at TEXT DEFAULT CURRENT_TIMESTAMP,
            updated_by TEXT,
            updated_at TEXT
        )
    """)

    # Common issues: the same sub-category reported many times (see common.py).
    import common
    common.init(conn)
    common.init_seen(conn)
    import agent_chats
    agent_chats.init(conn)
    import owner
    owner.init(conn)

    # The assistant's conversations, kept so they survive a restart and show in the chat history.
    # state holds the conversation itself (LangGraph checkpoint); the other columns are its summary.
    conn.execute("""
        CREATE TABLE IF NOT EXISTS intake_chats (
            thread_id TEXT PRIMARY KEY,
            username TEXT NOT NULL,
            title TEXT,
            status TEXT,
            issue_id INTEGER,
            state BLOB,
            created_at TEXT DEFAULT CURRENT_TIMESTAMP,
            updated_at TEXT DEFAULT CURRENT_TIMESTAMP
        )
    """)
    conn.execute("CREATE INDEX IF NOT EXISTS idx_intake_chats_user ON intake_chats (username, updated_at)")

    conn.execute("""
        CREATE TABLE IF NOT EXISTS issues (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            title TEXT NOT NULL,
            description TEXT,
            department TEXT NOT NULL,
            category TEXT,
            priority TEXT DEFAULT 'Medium',
            status TEXT DEFAULT 'Open',
            raised_by TEXT NOT NULL,
            assigned_to TEXT,
            resolution_note TEXT,
            created_at TEXT DEFAULT CURRENT_TIMESTAMP,
            updated_at TEXT DEFAULT CURRENT_TIMESTAMP
        )
    """)

    conn.execute("""
        CREATE TABLE IF NOT EXISTS activity (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            issue_id INTEGER NOT NULL,
            actor TEXT NOT NULL,
            action TEXT NOT NULL,
            from_status TEXT,
            to_status TEXT,
            note TEXT,
            created_at TEXT DEFAULT CURRENT_TIMESTAMP
        )
    """)

    conn.execute("""
        CREATE TABLE IF NOT EXISTS attachments (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            issue_id INTEGER,              -- NULL until the issue it was uploaded for is raised
            uploaded_by TEXT NOT NULL,
            mime TEXT NOT NULL,
            size INTEGER NOT NULL,
            data BLOB NOT NULL,
            created_at TEXT DEFAULT CURRENT_TIMESTAMP
        )
    """)
    conn.execute("CREATE INDEX IF NOT EXISTS attachments_issue ON attachments(issue_id)")
    conn.execute("""
        CREATE TABLE IF NOT EXISTS comments (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            issue_id INTEGER NOT NULL,
            author TEXT NOT NULL,
            body TEXT NOT NULL,
            created_at TEXT DEFAULT CURRENT_TIMESTAMP
        )
    """)

    # Columns added for the intake chatbot. Added in place on older databases.
    add_column(conn, "issues", "sub_category", "TEXT")
    add_column(conn, "issues", "urgency", "TEXT")            # blocked / degraded / minor / request
    add_column(conn, "issues", "scope", "TEXT")              # one_person / team / department / organisation
    add_column(conn, "issues", "priority_suggested", "TEXT") # what the rules gave, before any change
    add_column(conn, "issues", "priority_reason", "TEXT")    # plain-language reason shown to people
    add_column(conn, "issues", "actions_taken", "TEXT")      # JSON list: what the requester already tried
    add_column(conn, "issues", "intake_original", "TEXT")    # the requester's own words, before cleaning
    add_column(conn, "issues", "intake_transcript", "TEXT")  # JSON: the assistant conversation before raising
    add_column(conn, "issues", "ai_hints", "TEXT")           # JSON: cached hints for the agent
    add_column(conn, "issues", "ai_hints_at", "TEXT")        # when the hints were made

    # SLA: two deadlines per issue, set from its priority (see sla.py). Times are UTC,
    # in the same format as CURRENT_TIMESTAMP, so they compare as text.
    for col, kind in (("response_due_at", "TEXT"),      # first response (agent acts) due
                      ("response_warn_at", "TEXT"),     # 80% of the response time used
                      ("responded_at", "TEXT"),         # when the agent first acted
                      ("resolve_due_at", "TEXT"),       # fix due
                      ("resolve_warn_at", "TEXT"),
                      ("resolved_at", "TEXT"),          # when it was resolved (clock stops)
                      ("response_warned", "INTEGER NOT NULL DEFAULT 0"),
                      ("response_breached", "INTEGER NOT NULL DEFAULT 0"),
                      ("resolve_warned", "INTEGER NOT NULL DEFAULT 0"),
                      ("resolve_breached", "INTEGER NOT NULL DEFAULT 0")):
        add_column(conn, "issues", col, kind)
    # The targets per priority, editable by a manager. They apply to issues raised afterwards.
    # Per company; a company without its own rows uses sla.DEFAULT_TARGETS.
    conn.execute("""
        CREATE TABLE IF NOT EXISTS sla_targets (
            company_id INTEGER NOT NULL,
            priority TEXT NOT NULL,
            response_minutes INTEGER NOT NULL,
            resolve_minutes INTEGER NOT NULL,
            PRIMARY KEY (company_id, priority)
        )
    """)

    # "Me too": other people affected by the same issue. One row per person.
    conn.execute("""
        CREATE TABLE IF NOT EXISTS acknowledgements (
            issue_id INTEGER NOT NULL,
            username TEXT NOT NULL,
            created_at TEXT DEFAULT CURRENT_TIMESTAMP,
            PRIMARY KEY (issue_id, username)
        )
    """)

    # How each chatbot conversation ended: solved (no ticket), me_too, raised, cancelled.
    conn.execute("""
        CREATE TABLE IF NOT EXISTS intake_outcomes (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            username TEXT NOT NULL,
            outcome TEXT NOT NULL,
            issue_id INTEGER,
            created_at TEXT DEFAULT CURRENT_TIMESTAMP
        )
    """)

    create_department_tables(conn)

    # Which departments exist: managers add and remove them on the admin page.
    # Removing switches one off (active=0) and keeps the row, so its old issues,
    # agents and history still make sense and adding it again brings it back.
    conn.execute("""
        CREATE TABLE IF NOT EXISTS departments (
            company_id INTEGER NOT NULL,
            name TEXT NOT NULL COLLATE NOCASE,
            active INTEGER NOT NULL DEFAULT 1,
            created_at TEXT DEFAULT CURRENT_TIMESTAMP,
            PRIMARY KEY (company_id, name)
        )
    """)
    import taxonomy   # here, not at the top: taxonomy imports this module
    taxonomy.create_table(conn)
    # Companies: company_id everywhere, and old data moved into company 1 (once).
    import companies
    companies.migrate(conn)

    # Microsoft Teams: the manager types the person's work sign-in (teams_upn); their permanent Teams
    # ID (teams_aad_id) is saved on their first message to the bot. teams_tenant_id: the company's
    # Microsoft 365 organisation; messages from any other organisation are refused.
    add_column(conn, "users", "teams_upn", "TEXT")
    add_column(conn, "users", "teams_aad_id", "TEXT")
    add_column(conn, "companies", "teams_tenant_id", "TEXT")
    conn.execute("CREATE UNIQUE INDEX IF NOT EXISTS ux_users_teams_upn ON users(lower(teams_upn)) "
                 "WHERE teams_upn IS NOT NULL AND deleted_at IS NULL")
    conn.execute("CREATE UNIQUE INDEX IF NOT EXISTS ux_users_teams_aad ON users(teams_aad_id) "
                 "WHERE teams_aad_id IS NOT NULL AND deleted_at IS NULL")
    # Each person's Teams chat: where to send replies and notifications, and the chat state.
    conn.execute("""CREATE TABLE IF NOT EXISTS teams_sessions (
        username TEXT PRIMARY KEY, company_id INTEGER, conversation_id TEXT, service_url TEXT,
        bot_json TEXT, user_json TEXT, intake_thread TEXT, history TEXT, context_ids TEXT, updated_at TEXT)""")
    # The newest bell notification already copied to the person's Teams chat (teams_bot.py).
    add_column(conn, "teams_sessions", "last_notified_id", "INTEGER")
    # WhatsApp bot (whatsapp_bot.py): each person's chat state, found by their mobile number.
    conn.execute("""CREATE TABLE IF NOT EXISTS whatsapp_sessions (
        username TEXT PRIMARY KEY, wa_id TEXT, company_id INTEGER, intake_thread TEXT, buttons TEXT,
        edits TEXT, awaiting TEXT, last_inbound_at TEXT, last_notified_id INTEGER, updated_at TEXT)""")
    # Message IDs already answered: Meta may deliver one message more than once.
    conn.execute("CREATE TABLE IF NOT EXISTS whatsapp_seen (message_id TEXT PRIMARY KEY, seen_at TEXT)")
    conn.execute("CREATE UNIQUE INDEX IF NOT EXISTS ux_companies_teams_tenant ON companies(lower(teams_tenant_id)) "
                 "WHERE teams_tenant_id IS NOT NULL AND deleted_at IS NULL")

    conn.commit()
    conn.close()


def create_department_tables(conn):
    """Each department's own records, looked up by the agent's AI hints (see dept_tools.py).
    Rows linked to a person use their username. Fill with seed_department_data.py."""
    conn.executescript("""
        -- HR
        CREATE TABLE IF NOT EXISTS employee_profiles (
            username TEXT PRIMARY KEY,
            full_name TEXT NOT NULL,
            team TEXT,
            job_title TEXT,
            manager TEXT,
            location TEXT,
            employment_type TEXT,          -- Full-time / Contract / Intern
            join_date TEXT
        );
        CREATE TABLE IF NOT EXISTS leave_balances (
            username TEXT NOT NULL,
            year INTEGER NOT NULL,
            leave_type TEXT NOT NULL,      -- Casual / Sick / Earned / ...
            total REAL NOT NULL,
            used REAL NOT NULL DEFAULT 0,
            pending REAL NOT NULL DEFAULT 0,   -- applied, not yet approved
            PRIMARY KEY (username, year, leave_type)
        );

        -- IT
        CREATE TABLE IF NOT EXISTS assets (
            asset_tag TEXT PRIMARY KEY,
            asset_type TEXT NOT NULL,      -- Laptop / Monitor / Phone / Headset / ...
            model TEXT NOT NULL,
            serial_no TEXT,
            assigned_to TEXT,              -- username, NULL when in store
            purchase_date TEXT,
            warranty_until TEXT,
            status TEXT NOT NULL DEFAULT 'In use',   -- In use / In store / In repair / Retired
            notes TEXT
        );
        CREATE TABLE IF NOT EXISTS spare_parts (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            part_name TEXT NOT NULL,
            compatible_with TEXT,          -- models, or 'Any'
            quantity INTEGER NOT NULL DEFAULT 0,
            reorder_level INTEGER NOT NULL DEFAULT 0,
            location TEXT
        );

        -- Administration
        CREATE TABLE IF NOT EXISTS rooms (
            room TEXT PRIMARY KEY,
            floor TEXT,
            room_type TEXT,                -- Meeting / Work area / Pantry / ...
            capacity INTEGER,
            ac_unit TEXT,
            last_ac_service TEXT,
            status TEXT NOT NULL DEFAULT 'Available',
            notes TEXT
        );
        CREATE TABLE IF NOT EXISTS facility_inventory (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            item TEXT NOT NULL,
            category TEXT,                 -- Furniture / Stationery / Pantry / Cleaning / ...
            quantity INTEGER NOT NULL DEFAULT 0,
            reorder_level INTEGER NOT NULL DEFAULT 0,
            location TEXT
        );

        -- Finance
        CREATE TABLE IF NOT EXISTS payroll (
            username TEXT NOT NULL,
            month TEXT NOT NULL,           -- YYYY-MM
            gross REAL,
            deductions REAL,
            net REAL,
            status TEXT NOT NULL,          -- Processed / Credited / On hold / Failed
            credited_on TEXT,
            bank_last4 TEXT,
            remarks TEXT,
            PRIMARY KEY (username, month)
        );
        CREATE TABLE IF NOT EXISTS reimbursements (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            username TEXT NOT NULL,
            claim_type TEXT NOT NULL,      -- Travel / Internet / Medical / ...
            amount REAL NOT NULL,
            submitted_on TEXT,
            status TEXT NOT NULL,          -- Submitted / Approved / Paid / Rejected
            remarks TEXT
        );

        -- Operations
        CREATE TABLE IF NOT EXISTS shift_roster (
            username TEXT NOT NULL,
            shift_date TEXT NOT NULL,
            shift TEXT NOT NULL,           -- Morning / General / Evening / Night / Off
            location TEXT,
            PRIMARY KEY (username, shift_date)
        );
        CREATE TABLE IF NOT EXISTS vendor_contracts (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            vendor TEXT NOT NULL,
            service TEXT NOT NULL,         -- what they handle: AC, cleaning, cab, ...
            contact TEXT,
            contract_end TEXT,
            sla TEXT,
            status TEXT NOT NULL DEFAULT 'Active'
        );
    """)


def add_column(conn, table, column, col_type):
    cols = {row["name"] for row in conn.execute(f"PRAGMA table_info({table})")}
    if column not in cols:
        conn.execute(f"ALTER TABLE {table} ADD COLUMN {column} {col_type}")