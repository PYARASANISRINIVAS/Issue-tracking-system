import jwt, datetime, os
from pathlib import Path
from dotenv import load_dotenv
from passlib.context import CryptContext
from fastapi import Depends, HTTPException
from fastapi.security import HTTPBearer, HTTPAuthorizationCredentials
from database import get_db

load_dotenv(Path(__file__).parent / ".env")

SECRET = os.getenv("JWT_SECRET")
if not SECRET or len(SECRET) < 32:
    raise RuntimeError("JWT_SECRET must be set in backend/.env (at least 32 characters)")
pwd_context = CryptContext(schemes=["bcrypt"], deprecated="auto")
security = HTTPBearer()

def hash_password(password):
    return pwd_context.hash(password)

def verify_password(plain, hashed):
    return pwd_context.verify(plain, hashed)

def create_token(username, role):
    payload = {
        "username": username,
        "role": role,
        "exp": datetime.datetime.now(datetime.timezone.utc) + datetime.timedelta(hours=8),
    }
    return jwt.encode(payload, SECRET, algorithm="HS256")

def get_current_user(credentials: HTTPAuthorizationCredentials = Depends(security)):
    try:
        payload = jwt.decode(credentials.credentials, SECRET, algorithms=["HS256"])
    except jwt.PyJWTError:
        raise HTTPException(status_code=401, detail="Invalid or expired token")
    # Read the role from the database, not the token, so role changes and
    # deleted accounts take effect immediately.
    # The company too: someone whose company was switched off or deleted is signed out at once.
    conn = get_db()
    try:
        row = conn.execute("SELECT username, role, department, company_id FROM users "
                           "WHERE username=? AND deleted_at IS NULL", (payload.get("username"),)).fetchone()
        company_ok = row is not None and (row["role"] == "superadmin" or conn.execute(
            "SELECT 1 FROM companies WHERE id=? AND active=1 AND deleted_at IS NULL", (row["company_id"],)).fetchone())
    finally:
        conn.close()
    if not row or not company_ok:
        raise HTTPException(status_code=401, detail="Invalid or expired token")
    # company_id: every query filters by it. The owner (superadmin) has none and sees no company's data.
    return {"username": row["username"], "role": row["role"], "department": row["department"],
            "company_id": row["company_id"] if row["role"] != "superadmin" else None}

def require_role(*roles):
    def checker(user=Depends(get_current_user)):
        if user["role"] not in roles:
            raise HTTPException(status_code=403, detail="Not allowed")
        return user
    return checker