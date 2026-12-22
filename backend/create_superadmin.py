"""Creates (or resets) the application owner's account, role 'superadmin'.

Run it yourself on the server - it asks for the password, which is never shown or stored in plain text:
    venv\\Scripts\\python backend\\create_superadmin.py
Managers can't see, edit or delete this account; only this script manages it."""
import getpass
import os
import sys

os.chdir(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.getcwd())
import database  # noqa: E402
from auth import hash_password  # noqa: E402

database.init_db()
username = input("Owner username: ").strip()
if not username or len(username) < 3:
    sys.exit("Username needs at least 3 characters.")
email = input("Owner email: ").strip().lower()
password = getpass.getpass("Password (min 10 characters): ")
if len(password) < 10 or password != getpass.getpass("Repeat password: "):
    sys.exit("Passwords too short or don't match. Nothing changed.")
conn = database.get_db()
row = conn.execute("SELECT id, role FROM users WHERE username=?", (username,)).fetchone()
if row and row["role"] != "superadmin":
    sys.exit(f"'{username}' is already a {row['role']}. Choose another username.")
if row:
    conn.execute("UPDATE users SET password=?, email=?, deleted_at=NULL WHERE id=?",
                 (hash_password(password), email, row["id"]))
    print(f"Owner '{username}' updated.")
else:
    conn.execute("INSERT INTO users (username, password, role, email) VALUES (?,?,?,?)",
                 (username, hash_password(password), "superadmin", email))
    print(f"Owner '{username}' created. Sign in on the normal login page.")
conn.commit()
conn.close()
