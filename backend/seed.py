
from database import get_db
from auth import hash_password


DEMO_PASSWORD = "Acxelin@123"

# ---------------- USERS ----------------

USERS = [
    ("demo_employee", "employee"),
    ("demo_employee2", "employee"),
    ("demo_agent_it", "agent"),
    ("demo_agent_hr", "agent"),
    ("demo_agent_admin", "agent"),
    ("demo_agent_ops", "agent"),
    ("demo_agent_finance", "agent"),
    ("demo_manager", "manager"),
]


# ---------------- ISSUES ----------------

ISSUES = [
    {
        "title": "Laptop running very slowly",
        "description": "Laptop takes several minutes to start and applications frequently freeze.",
        "department": "IT",
        "category": "Hardware",
        "priority": "High",
        "status": "Working",
        "raised_by": "demo_employee",
        "assigned_to": "demo_agent_it",
        "resolution_note": None,
        "comments": [
            ("demo_employee", "The issue started earlier this week."),
            ("demo_agent_it", "I have started checking system performance."),
        ],
        "activity": [
            ("demo_employee", "raised", None, "Open", "Issue submitted"),
            ("demo_agent_it", "status_changed", "Open", "Acknowledged", "Issue acknowledged"),
            ("demo_agent_it", "status_changed", "Acknowledged", "Working", "Diagnosis started"),
        ],
    },
    {
        "title": "VPN connection is failing",
        "description": "Unable to connect to the company VPN while working remotely.",
        "department": "IT",
        "category": "Network",
        "priority": "High",
        "status": "Open",
        "raised_by": "demo_employee2",
        "assigned_to": None,
        "resolution_note": None,
        "comments": [
            ("demo_employee2", "I restarted the VPN client but the issue continues."),
        ],
        "activity": [
            ("demo_employee2", "raised", None, "Open", "Issue submitted"),
        ],
    },
    {
        "title": "Email account access request",
        "description": "A new team member needs access to the shared department mailbox.",
        "department": "IT",
        "category": "Email and Access",
        "priority": "Medium",
        "status": "Resolved",
        "raised_by": "demo_employee",
        "assigned_to": "demo_agent_it",
        "resolution_note": "Shared mailbox permissions were successfully granted.",
        "comments": [
            ("demo_agent_it", "Access permissions have been updated."),
            ("demo_employee", "Confirmed. I can access the mailbox now."),
        ],
        "activity": [
            ("demo_employee", "raised", None, "Open", "Issue submitted"),
            ("demo_agent_it", "status_changed", "Open", "Acknowledged", "Issue acknowledged"),
            ("demo_agent_it", "status_changed", "Acknowledged", "Working", "Access verification"),
            ("demo_agent_it", "status_changed", "Working", "Resolved", "Permissions updated"),
        ],
    },
    {
        "title": "Attendance correction required",
        "description": "Attendance is showing absent even though the employee was present.",
        "department": "HR",
        "category": "Attendance",
        "priority": "Medium",
        "status": "Acknowledged",
        "raised_by": "demo_employee2",
        "assigned_to": "demo_agent_hr",
        "resolution_note": None,
        "comments": [
            ("demo_employee2", "I can share the entry confirmation if required."),
            ("demo_agent_hr", "We are checking the attendance record."),
        ],
        "activity": [
            ("demo_employee2", "raised", None, "Open", "Issue submitted"),
            ("demo_agent_hr", "status_changed", "Open", "Acknowledged", "Request received"),
        ],
    },
    {
        "title": "Air conditioning not working",
        "description": "The air conditioning unit in the second-floor meeting room is not cooling.",
        "department": "Administration",
        "category": "Facilities",
        "priority": "High",
        "status": "Open",
        "raised_by": "demo_employee",
        "assigned_to": None,
        "resolution_note": None,
        "comments": [
            ("demo_employee", "The room becomes uncomfortable during afternoon meetings."),
        ],
        "activity": [
            ("demo_employee", "raised", None, "Open", "Issue submitted"),
        ],
    },
    {
        "title": "Request for additional office supplies",
        "description": "The department needs notebooks, pens and printer paper.",
        "department": "Administration",
        "category": "Office Supplies",
        "priority": "Low",
        "status": "Closed",
        "raised_by": "demo_employee2",
        "assigned_to": "demo_agent_admin",
        "resolution_note": "Requested supplies were delivered.",
        "comments": [
            ("demo_agent_admin", "The supplies have been delivered."),
            ("demo_employee2", "Received. Thank you."),
        ],
        "activity": [
            ("demo_employee2", "raised", None, "Open", "Issue submitted"),
            ("demo_agent_admin", "status_changed", "Open", "Acknowledged", "Request acknowledged"),
            ("demo_agent_admin", "status_changed", "Acknowledged", "Working", "Request processed"),
            ("demo_agent_admin", "status_changed", "Working", "Resolved", "Supplies delivered"),
            ("demo_employee2", "confirmed_closed", "Resolved", "Closed", "Requester confirmed resolution"),
        ],
    },
    {
        "title": "Delay in vendor delivery",
        "description": "A scheduled vendor delivery has not arrived, affecting operations.",
        "department": "Operations",
        "category": "Vendor and Delivery",
        "priority": "Medium",
        "status": "Reopened",
        "raised_by": "demo_employee",
        "assigned_to": "demo_agent_ops",
        "resolution_note": "The vendor was contacted, but the delivery was delayed again.",
        "comments": [
            ("demo_agent_ops", "The vendor initially confirmed dispatch."),
            ("demo_employee", "The delivery has been delayed again."),
        ],
        "activity": [
            ("demo_employee", "raised", None, "Open", "Issue submitted"),
            ("demo_agent_ops", "status_changed", "Open", "Working", "Vendor contacted"),
            ("demo_agent_ops", "status_changed", "Working", "Resolved", "Vendor confirmed dispatch"),
            ("demo_employee", "reopened", "Resolved", "Reopened", "Issue occurred again"),
        ],
    },
    {
        "title": "Reimbursement status update",
        "description": "An employee needs an update on their reimbursement claim.",
        "department": "Finance",
        "category": "Reimbursement",
        "priority": "Low",
        "status": "Working",
        "raised_by": "demo_employee2",
        "assigned_to": "demo_agent_finance",
        "resolution_note": None,
        "comments": [
            ("demo_employee2", "All required bills were submitted."),
            ("demo_agent_finance", "Documents are being reviewed."),
        ],
        "activity": [
            ("demo_employee2", "raised", None, "Open", "Issue submitted"),
            ("demo_agent_finance", "status_changed", "Open", "Acknowledged", "Claim received"),
            ("demo_agent_finance", "status_changed", "Acknowledged", "Working", "Document review started"),
        ],
    },
    {
        "title": "Invoice details clarification",
        "description": "Clarification is required on a vendor invoice before processing.",
        "department": "Finance",
        "category": "Billing and Invoices",
        "priority": "Medium",
        "status": "Withdrawn",
        "raised_by": "demo_employee",
        "assigned_to": None,
        "resolution_note": None,
        "comments": [
            ("demo_employee", "The vendor sent a corrected invoice."),
        ],
        "activity": [
            ("demo_employee", "raised", None, "Open", "Issue submitted"),
            ("demo_employee", "withdrawn", "Open", "Withdrawn", "Corrected invoice received"),
        ],
    },
    {
        "title": "Printer is showing a paper jam",
        "description": "The shared printer reports a paper jam even after checking the paper tray.",
        "department": "Administration",
        "category": "Printer",
        "priority": "Low",
        "status": "Resolved",
        "raised_by": "demo_employee2",
        "assigned_to": "demo_agent_admin",
        "resolution_note": "Removed stuck paper and tested the printer successfully.",
        "comments": [
            ("demo_agent_admin", "The printer is working after clearing the jam."),
        ],
        "activity": [
            ("demo_employee2", "raised", None, "Open", "Issue submitted"),
            ("demo_agent_admin", "status_changed", "Open", "Working", "Printer inspection started"),
            ("demo_agent_admin", "status_changed", "Working", "Resolved", "Paper jam cleared"),
        ],
    },
]


# ---------------- INSERT USERS ----------------

def seed_users(conn):
    created = 0

    for username, role in USERS:

        existing = conn.execute(
            "SELECT id FROM users WHERE username = ?",
            (username,)
        ).fetchone()

        if existing:
            continue

        conn.execute(
            """
            INSERT INTO users (username, password, role)
            VALUES (?, ?, ?)
            """,
            (username, hash_password(DEMO_PASSWORD), role)
        )

        created += 1

    return created


# ---------------- INSERT ISSUES ----------------

def seed_issues(conn):
    created = 0

    for item in ISSUES:

        existing = conn.execute(
            """
            SELECT id FROM issues
            WHERE title = ? AND raised_by = ?
            """,
            (item["title"], item["raised_by"])
        ).fetchone()

        if existing:
            continue

        cursor = conn.execute(
            """
            INSERT INTO issues (
                title, description, department, category,
                priority, status, raised_by, assigned_to,
                resolution_note
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                item["title"],
                item["description"],
                item["department"],
                item["category"],
                item["priority"],
                item["status"],
                item["raised_by"],
                item["assigned_to"],
                item["resolution_note"],
            )
        )

        issue_id = cursor.lastrowid

        # Insert activity history
        for actor, action, old_status, new_status, note in item["activity"]:

            conn.execute(
                """
                INSERT INTO activity (
                    issue_id, actor, action,
                    from_status, to_status, note
                )
                VALUES (?, ?, ?, ?, ?, ?)
                """,
                (
                    issue_id,
                    actor,
                    action,
                    old_status,
                    new_status,
                    note
                )
            )

        # Insert comments
        for author, body in item["comments"]:

            conn.execute(
                """
                INSERT INTO comments (issue_id, author, body)
                VALUES (?, ?, ?)
                """,
                (issue_id, author, body)
            )

        created += 1

    return created


# ---------------- MAIN ----------------

def main():

    conn = get_db()

    try:
        users_created = seed_users(conn)
        issues_created = seed_issues(conn)

        conn.commit()

        total_users = conn.execute(
            "SELECT COUNT(*) FROM users"
        ).fetchone()[0]

        total_issues = conn.execute(
            "SELECT COUNT(*) FROM issues"
        ).fetchone()[0]

        total_activity = conn.execute(
            "SELECT COUNT(*) FROM activity"
        ).fetchone()[0]

        total_comments = conn.execute(
            "SELECT COUNT(*) FROM comments"
        ).fetchone()[0]

        print("\n======================================")
        print(" ACXELIN AGENTIX - DUMMY DATA SEEDED")
        print("======================================")

        print(f"New users created:    {users_created}")
        print(f"New issues created:   {issues_created}")
        print(f"Total users:          {total_users}")
        print(f"Total issues:         {total_issues}")
        print(f"Activity records:     {total_activity}")
        print(f"Comments:             {total_comments}")

        print("\nDEMO PASSWORD:", DEMO_PASSWORD)

        print("\nDEMO ACCOUNTS:")

        for username, role in USERS:
            print(f"{username:<24} {role}")

        print("\nData successfully stored in app.db!")

    except Exception:
        conn.rollback()
        raise

    finally:
        conn.close()


if __name__ == "__main__":
    main()
