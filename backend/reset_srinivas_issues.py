"""Replace srinivas's issues with 10 demo issues, 2 per department, each one
chosen so the agent's hints have company records to show. No AI calls.

Run from the backend folder:  python reset_srinivas_issues.py
A backup was taken first: app.backup-before-srinivas-reset.db"""
import sqlite3

USER = "srinivas"
LINKED = ("activity", "comments", "acknowledgements", "intake_outcomes")

ISSUES = [
    # (department, category, sub_category, priority, title, description)
    ("HR", "Leave", None, "Medium", "Need 3 days casual leave next week",
     "I need casual leave from Monday to Wednesday next week for a family function. Please confirm "
     "whether I have enough casual leave left and if the leave I applied for last week is still pending."),
    ("HR", "Attendance", None, "Medium", "Shift timing changed without notice",
     "My shift on the roster was changed from general to night shift without anyone telling me. "
     "I only found out when I checked the roster today."),
    ("IT", "Hardware", "Laptop / Desktop", "High", "Laptop screen flickering when I move the lid",
     "The laptop display flickers and sometimes goes black when I open or move the lid. "
     "An external monitor works fine. I restarted the laptop but it still happens."),
    ("IT", "Hardware", "Keyboard / Mouse", "Medium", "Laptop keyboard keys not working",
     "The E and R keys on my laptop keyboard stopped responding since yesterday. "
     "Other keys work. I cleaned the keyboard but it didn't help."),
    ("Administration", "AC / Heating", None, "High", "AC not cooling in Meeting Room 3",
     "The AC in Meeting Room 3 is blowing warm air. We have client calls in that room all afternoon "
     "and it is very hot."),
    ("Administration", "Furniture", None, "Low", "Office chair wheel broken",
     "One of the wheels of my office chair came off and the chair tilts to one side. "
     "I need a replacement wheel or another chair."),
    ("Finance", "Salary Discrepancy", None, "Urgent", "Salary for last month not credited",
     "My salary for last month has not been credited to my bank account yet. "
     "Other people in my team have received theirs."),
    ("Finance", "Reimbursements", None, "Medium", "Travel reimbursement still pending",
     "I submitted my travel reimbursement claim a few weeks ago and it still shows as pending. "
     "Please let me know if anything is missing."),
    ("Operations", "Resource Availability", None, "Medium", "Night shift roster swap request",
     "I would like to swap my night shift next week with a colleague who has agreed to it. "
     "Please update the roster."),
    ("Operations", "Vendor / Delivery", None, "High", "Office cab didn't pick me up",
     "The office cab didn't come to my pickup point this morning and I had to come on my own. "
     "This has happened twice this week."),
]


def main():
    conn = sqlite3.connect("app.db")
    try:
        old = [r[0] for r in conn.execute("SELECT id FROM issues WHERE raised_by=?", (USER,))]
        marks = ",".join("?" * len(old))
        if old:
            for table in LINKED:
                conn.execute(f"DELETE FROM {table} WHERE issue_id IN ({marks})", old)
            conn.execute(f"DELETE FROM issues WHERE id IN ({marks})", old)
        new = []
        for dept, cat, sub, prio, title, desc in ISSUES:
            cur = conn.execute(
                "INSERT INTO issues (title, description, department, category, sub_category, priority, status, "
                "raised_by, created_at, updated_at) VALUES (?,?,?,?,?,?,'Open',?,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)",
                (title, desc, dept, cat, sub, prio, USER))
            conn.execute("INSERT INTO activity (issue_id, actor, action, from_status, to_status, note) "
                         "VALUES (?, ?, 'raised', NULL, 'Open', NULL)", (cur.lastrowid, USER))
            new.append((cur.lastrowid, dept, title))
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()
    print(f"Removed {len(old)} old issues: {old}")
    for i, dept, title in new:
        print(f"  #{i} [{dept}] {title}")


if __name__ == "__main__":
    main()
