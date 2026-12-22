"""Dummy records for each department: HR leave and profiles, IT assets and spare parts,
Administration rooms and inventory, Finance payroll and claims, Operations shifts and vendors.

Run from the backend folder:   python seed_department_data.py
It replaces everything in these tables (not users or issues), so it can be run again.
Every active user gets their own rows, made the same way each time from their username."""
import datetime
import random

from database import get_db, init_db

TODAY = datetime.date.today()
YEAR = TODAY.year

TEAMS = [("Engineering", "Software Engineer"), ("Engineering", "QA Engineer"), ("Sales", "Account Executive"),
         ("Support", "Support Specialist"), ("Marketing", "Content Strategist"), ("Operations", "Operations Analyst"),
         ("Finance", "Accountant"), ("HR", "HR Generalist"), ("IT", "IT Support Engineer"),
         ("Administration", "Facilities Coordinator")]
LOCATIONS = ["Hyderabad - Floor 3", "Hyderabad - Floor 4", "Bengaluru - Floor 2", "Remote"]
LAPTOPS = ["Dell Latitude 5420", "Lenovo ThinkPad T14", "HP EliteBook 840 G8", "MacBook Air M2"]
LEAVE_TYPES = [("Casual", 12), ("Sick", 8), ("Earned", 18)]

SPARE_PARTS = [
    # part, compatible with, quantity, reorder level, location
    ("Display cable (eDP)", "Dell Latitude 5420", 4, 2, "IT store - shelf B2"),
    ("14\" LCD panel", "Dell Latitude 5420", 1, 2, "IT store - shelf B3"),
    ("14\" LCD panel", "Lenovo ThinkPad T14", 0, 1, "IT store - shelf B3"),
    ("Display cable (eDP)", "Lenovo ThinkPad T14", 2, 1, "IT store - shelf B2"),
    ("Keyboard", "Lenovo ThinkPad T14", 3, 2, "IT store - shelf C1"),
    ("Keyboard", "HP EliteBook 840 G8", 0, 2, "IT store - shelf C1"),
    ("Battery 4-cell", "Dell Latitude 5420", 2, 2, "IT store - shelf A4"),
    ("Battery 3-cell", "HP EliteBook 840 G8", 1, 2, "IT store - shelf A4"),
    ("65W USB-C charger", "Any USB-C laptop", 9, 4, "IT store - shelf A1"),
    ("90W barrel charger", "Dell Latitude 5420", 3, 2, "IT store - shelf A1"),
    ("USB-C docking station", "Any USB-C laptop", 5, 3, "IT store - shelf D2"),
    ("HDMI cable 2m", "Any", 14, 5, "IT store - shelf D1"),
    ("24\" monitor Dell P2422H", "Any", 2, 2, "IT store - floor"),
    ("Wired mouse", "Any", 20, 8, "IT store - shelf E1"),
    ("Wireless keyboard + mouse set", "Any", 4, 3, "IT store - shelf E1"),
    ("USB headset", "Any", 6, 4, "IT store - shelf E2"),
    ("Thermal paste", "Any laptop", 8, 2, "IT store - drawer 2"),
    ("Laptop cooling fan", "HP EliteBook 840 G8", 1, 1, "IT store - drawer 3"),
    ("Network LAN cable 3m", "Any", 25, 10, "IT store - shelf D1"),
    ("Printer toner HP 89A", "HP LaserJet M507", 2, 3, "Admin store - rack 1"),
]

ROOMS = [
    # room, floor, type, capacity, AC unit, days since AC service, status, notes
    ("Meeting Room 1", "3", "Meeting", 6, "Daikin split 1.5T", 40, "Available", None),
    ("Meeting Room 2", "3", "Meeting", 8, "Daikin split 2T", 95, "Available", None),
    ("Meeting Room 3", "3", "Meeting", 10, "Voltas cassette 3T", 215, "Available", "AC cooling complaints in Oct"),
    ("Board Room", "4", "Meeting", 16, "Blue Star ducted", 60, "Available", None),
    ("Work Area A", "3", "Work area", 60, "Central AHU-3", 30, "Available", None),
    ("Work Area B", "4", "Work area", 55, "Central AHU-4", 185, "Available", "AHU-4 filter due"),
    ("Pantry 3F", "3", "Pantry", 20, "None", None, "Available", "Water purifier serviced last month"),
    ("Server Room", "3", "Restricted", 0, "Precision AC x2", 20, "Restricted", "Access by IT only"),
    ("Training Room", "2", "Training", 30, "Daikin cassette 4T", 120, "Under maintenance", "Projector being replaced"),
]

FACILITY_INVENTORY = [
    ("Office chair (ergonomic)", "Furniture", 6, 4, "Store room 2F"),
    ("Chair wheel / caster set", "Furniture", 12, 5, "Store room 2F"),
    ("Chair gas lift cylinder", "Furniture", 2, 3, "Store room 2F"),
    ("Desk (120cm)", "Furniture", 3, 2, "Store room 2F"),
    ("Monitor arm", "Furniture", 0, 2, "Store room 2F"),
    ("Whiteboard marker set", "Stationery", 40, 15, "Admin desk 3F"),
    ("A4 paper ream", "Stationery", 35, 20, "Admin desk 3F"),
    ("Notebook", "Stationery", 18, 10, "Admin desk 3F"),
    ("Tea / coffee supplies (boxes)", "Pantry", 9, 6, "Pantry 3F store"),
    ("Drinking water cans (20L)", "Pantry", 7, 10, "Pantry 3F"),
    ("Hand wash refill", "Cleaning", 5, 6, "Housekeeping room"),
    ("Tissue boxes", "Cleaning", 30, 12, "Housekeeping room"),
    ("LED tube light", "Electrical", 14, 6, "Maintenance room"),
    ("Extension board", "Electrical", 3, 4, "Maintenance room"),
    ("First aid kit", "Safety", 4, 3, "Reception"),
]

VENDORS = [
    # vendor, service, contact, days until contract end, SLA, status
    ("CoolAir Services", "AC repair and maintenance", "coolair-support (ext. 4410)", 140, "Visit within 24 hours", "Active"),
    ("SparkleClean Facility", "Housekeeping and cleaning", "sparkle-desk (ext. 4420)", 300, "Daily, on-call within 2 hours", "Active"),
    ("SafeRide Cabs", "Employee transport / cabs", "saferide-ops (ext. 4430)", 25, "Pickup delay under 15 minutes", "Renewal due"),
    ("PowerGrid Electricals", "Electrical and UPS maintenance", "powergrid (ext. 4440)", 210, "Visit within 4 hours", "Active"),
    ("FreshBite Caterers", "Cafeteria and pantry supplies", "freshbite (ext. 4450)", -12, "Daily delivery by 9 am", "Expired"),
    ("SecureGuard", "Security staff and access cards", "secureguard (ext. 4460)", 400, "24x7 on site", "Active"),
    ("PrintPro", "Printer servicing and toner", "printpro (ext. 4470)", 90, "Visit within 1 business day", "Active"),
    ("NetLink ISP", "Office internet line", "netlink-noc (ext. 4480)", 260, "Fault fix within 6 hours", "Active"),
]


def _rng(username):
    return random.Random(f"acxelin-{username}")   # same data for a user every run


def _day(offset):
    return (TODAY + datetime.timedelta(days=offset)).isoformat()


def _month(back):
    y, m = TODAY.year, TODAY.month - back
    while m <= 0:
        y, m = y - 1, m + 12
    return f"{y:04d}-{m:02d}"


def seed(conn):
    users = [r["username"] for r in conn.execute(
        "SELECT username FROM users WHERE deleted_at IS NULL ORDER BY id")]
    for table in ("employee_profiles", "leave_balances", "assets", "spare_parts", "rooms",
                  "facility_inventory", "payroll", "reimbursements", "shift_roster", "vendor_contracts"):
        conn.execute(f"DELETE FROM {table}")

    managers = [u for u in users if "manager" in u or u == "admin"] or ["admin"]
    for n, u in enumerate(users):
        r = _rng(u)
        team, title = TEAMS[r.randrange(len(TEAMS))]
        name = u.replace("_", " ").replace(".", " ").title()
        joined = _day(-r.randrange(120, 2600))
        conn.execute("INSERT INTO employee_profiles VALUES (?,?,?,?,?,?,?,?)",
                     (u, name, team, title, r.choice(managers), r.choice(LOCATIONS),
                      r.choice(["Full-time"] * 6 + ["Contract", "Intern"]), joined))

        # HR: leave for this year
        for leave_type, total in LEAVE_TYPES:
            used = r.randrange(0, total + 1)
            pending = r.choice([0, 0, 0, 1, 2]) if used < total else 0
            conn.execute("INSERT INTO leave_balances VALUES (?,?,?,?,?,?)", (u, YEAR, leave_type, total, used, pending))

        # IT: a laptop each, sometimes a monitor and a headset
        laptop = LAPTOPS[r.randrange(len(LAPTOPS))]
        bought = TODAY - datetime.timedelta(days=r.randrange(200, 1500))
        warranty = bought + datetime.timedelta(days=3 * 365)
        conn.execute("INSERT INTO assets VALUES (?,?,?,?,?,?,?,?,?)",
                     (f"ACX-LT-{1000 + n}", "Laptop", laptop, f"SN{r.randrange(10**7, 10**8)}", u,
                      bought.isoformat(), warranty.isoformat(), "In use",
                      r.choice([None, None, "Battery health 71% at last check", "Screen replaced once"])))
        if r.random() < 0.6:
            conn.execute("INSERT INTO assets VALUES (?,?,?,?,?,?,?,?,?)",
                         (f"ACX-MN-{2000 + n}", "Monitor", "Dell P2422H", f"SN{r.randrange(10**7, 10**8)}", u,
                          bought.isoformat(), (bought + datetime.timedelta(days=3 * 365)).isoformat(), "In use", None))
        if r.random() < 0.5:
            conn.execute("INSERT INTO assets VALUES (?,?,?,?,?,?,?,?,?)",
                         (f"ACX-HS-{3000 + n}", "Headset", "Jabra Evolve2 40", None, u,
                          bought.isoformat(), (bought + datetime.timedelta(days=2 * 365)).isoformat(), "In use", None))

        # Finance: the last three months of pay, and a claim or two
        gross = float(r.randrange(45, 180) * 1000)
        deductions = round(gross * 0.12, 2)
        for back in (3, 2, 1):
            status, credited, remarks = "Credited", _day(-30 * back + 1), None
            if back == 1:
                status, credited, remarks = r.choice([
                    ("Credited", _day(-9), None), ("Credited", _day(-9), None), ("Credited", _day(-9), None),
                    ("Processed", None, "In the bank file; credit expected within 2 working days"),
                    ("On hold", None, "Bank account verification pending"),
                    ("Failed", None, "Bank rejected the transfer: account number mismatch"),
                ])
            conn.execute("INSERT INTO payroll VALUES (?,?,?,?,?,?,?,?,?)",
                         (u, _month(back), gross, deductions, gross - deductions, status, credited,
                          f"{r.randrange(1000, 9999)}", remarks))
        for _ in range(r.randrange(0, 3)):
            conn.execute("INSERT INTO reimbursements (username, claim_type, amount, submitted_on, status, remarks) "
                         "VALUES (?,?,?,?,?,?)",
                         (u, r.choice(["Travel", "Internet", "Medical", "Client meal", "Certification"]),
                          float(r.randrange(5, 120) * 100), _day(-r.randrange(3, 60)),
                          r.choice(["Submitted", "Approved", "Paid", "Paid", "Rejected"]),
                          r.choice([None, None, "Bill missing", "Waiting for manager approval"])))

        # Operations: shifts for the last 3 and next 7 days
        base = r.choice(["Morning", "General", "General", "Evening", "Night"])
        for d in range(-3, 8):
            day = TODAY + datetime.timedelta(days=d)
            shift = "Off" if day.weekday() >= 5 else (base if r.random() > 0.15 else r.choice(["Morning", "Evening"]))
            conn.execute("INSERT INTO shift_roster VALUES (?,?,?,?)", (u, day.isoformat(), shift, r.choice(LOCATIONS[:3])))

    # Spare IT stock in the store
    for n, model in enumerate(["Dell Latitude 5420", "Lenovo ThinkPad T14"]):
        conn.execute("INSERT INTO assets VALUES (?,?,?,?,?,?,?,?,?)",
                     (f"ACX-LT-9{n:03d}", "Laptop", model, f"SNSTORE{n}", None, _day(-90), _day(3 * 365 - 90),
                      "In store", "Spare / loaner laptop"))

    conn.executemany("INSERT INTO spare_parts (part_name, compatible_with, quantity, reorder_level, location) "
                     "VALUES (?,?,?,?,?)", SPARE_PARTS)
    conn.executemany("INSERT INTO rooms VALUES (?,?,?,?,?,?,?,?)",
                     [(room, floor, kind, cap, ac, _day(-days) if days is not None else None, status, notes)
                      for room, floor, kind, cap, ac, days, status, notes in ROOMS])
    conn.executemany("INSERT INTO facility_inventory (item, category, quantity, reorder_level, location) "
                     "VALUES (?,?,?,?,?)", FACILITY_INVENTORY)
    conn.executemany("INSERT INTO vendor_contracts (vendor, service, contact, contract_end, sla, status) "
                     "VALUES (?,?,?,?,?,?)",
                     [(v, s, c, _day(d), sla, st) for v, s, c, d, sla, st in VENDORS])
    return len(users)


if __name__ == "__main__":
    init_db()
    conn = get_db()
    n = seed(conn)
    conn.commit()
    conn.close()
    print(f"Department data loaded for {n} users.")
