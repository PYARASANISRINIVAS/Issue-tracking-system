import json
from datetime import datetime, timezone
import logging
import os
import secrets
import threading
from fastapi import FastAPI, HTTPException, Depends, Request, Response, BackgroundTasks
from fastapi.middleware.cors import CORSMiddleware
from database import get_db, init_db
from schemas import (SlaTarget, CommonRule, AlertIn, AvailabilityUpdate, IntakeOwnIssue, IntakeAlert, RegisterRequest, UserCreate, UserUpdate, NotificationsRead, PasswordChange, LoginRequest, IssueCreate, StatusUpdate,
                     RouteUpdate, AssignUpdate, CommentCreate, RoleUpdate, DepartmentUpdate, DepartmentCreate, AccessRequestIn, ManagerCreate, CompanyCreate, CompanyUpdate,
                     IntakeStart, IntakeAnswer, IntakeChoice, IntakeReview)
from auth import (hash_password, verify_password, create_token,
                  get_current_user, require_role)  # auth loads backend/.env
import agent_assist
import alerts
import common
import intake
import mailer
import notify
import resolution_assist
import agent_bot
import agent_chats
from pydantic import BaseModel, Field
import sla
import store
import taxonomy

logger = logging.getLogger("issue_tracker")

# Counts "me too" acknowledgements for each issue row.
ISSUE_COLUMNS = ("issues.*, (SELECT COUNT(*) FROM acknowledgements a "
                 "WHERE a.issue_id = issues.id) AS acknowledgements")

app = FastAPI()
init_db()
notify.start_worker()
import teams_bot  # noqa: E402
teams_bot.start_notifier()   # copies new bell notifications into linked Teams chats

CORS_ORIGINS = [o.strip() for o in
                os.getenv("CORS_ORIGINS", "http://localhost:5173").split(",") if o.strip()]
app.add_middleware(CORSMiddleware, allow_origins=CORS_ORIGINS,
                   allow_methods=["GET", "POST", "PUT", "DELETE"],
                   allow_headers=["Authorization", "Content-Type"])

def log(conn, issue_id, actor, action, from_status=None, to_status=None, note=None):
    conn.execute(
        "INSERT INTO activity (issue_id, actor, action, from_status, to_status, note) VALUES (?,?,?,?,?,?)",
        (issue_id, actor, action, from_status, to_status, note))
    # Same transaction: the people concerned get a notification only if the change is saved.
    notify.record(conn, issue_id, actor, action, from_status, to_status, note)

@app.get("/notifications")
def list_notifications(user=Depends(get_current_user)):
    """The latest 30 notifications for the signed-in user, and how many are unread."""
    conn = get_db()
    rows = conn.execute("SELECT id, issue_id, alert_id, action, message, created_at, read_at FROM notifications "
                        "WHERE username=? ORDER BY id DESC LIMIT 30", (user["username"],)).fetchall()
    unread = conn.execute("SELECT COUNT(*) FROM notifications WHERE username=? AND read_at IS NULL",
                          (user["username"],)).fetchone()[0]
    conn.close()
    return {"unread": unread, "items": [dict(r) for r in rows]}

# ---------- DEPARTMENT ALERTS ----------
def _alert_fields(data: AlertIn, user):
    """Checks who may post for which department and the times; returns clean values."""
    if user["role"] == "agent":
        if data.department != user.get("department"):
            raise HTTPException(403, "Agents can post alerts only for their own department.")
    elif user["role"] != "manager":
        raise HTTPException(403, "Only agents and managers can manage alerts.")
    check_department(user, data.department)
    try:
        starts = alerts.to_utc(data.starts_at) or alerts.to_utc(datetime.now(timezone.utc).isoformat())
        ends = alerts.to_utc(data.ends_at)
    except ValueError:
        raise HTTPException(422, "Use a valid date and time.")
    if ends and ends <= alerts.to_utc(datetime.now(timezone.utc).isoformat()):
        raise HTTPException(422, "The end time must be in the future.")
    if ends and ends <= starts:
        raise HTTPException(422, "The end time must be after the start time.")
    title = data.title.strip()
    if len(title) < 3:
        raise HTTPException(422, "Give the alert a short title.")
    return data.department, title, (data.message or "").strip() or None, starts, ends

def _own_alert_or_404(conn, alert_id, user):
    if user["role"] not in ("agent", "manager"):
        conn.close(); raise HTTPException(403, "Only agents and managers can manage alerts.")
    row = alerts.get(conn, alert_id, user["company_id"])
    if not row:
        conn.close(); raise HTTPException(404, "Alert not found")
    if user["role"] == "agent" and row["department"] != user.get("department"):
        conn.close(); raise HTTPException(403, "Agents can manage alerts only for their own department.")
    return row

@app.get("/alerts")
def list_alerts(user=Depends(get_current_user)):
    """Employees: alerts active now. Agents: their department's. Managers: all.
    Alerts that ended over a week ago are left out."""
    conn = get_db()
    try:
        cid = user["company_id"]   # only the user's own company's alerts
        if user["role"] == "employee":
            return alerts.listing(conn, cid, active_only=True)
        if user["role"] == "agent":
            return alerts.listing(conn, cid, department=user.get("department") or "-")
        return alerts.listing(conn, cid)
    finally:
        conn.close()

@app.post("/alerts")
def create_alert(data: AlertIn, user=Depends(get_current_user)):
    fields = _alert_fields(data, user)
    conn = get_db()
    try:
        alert_id = alerts.create(conn, user["company_id"], user["username"], *fields)
        conn.commit()
        return alerts.as_dict(alerts.get(conn, alert_id, user["company_id"]))
    finally:
        conn.close()

@app.put("/alerts/{alert_id}")
def update_alert(alert_id: int, data: AlertIn, user=Depends(get_current_user)):
    fields = _alert_fields(data, user)
    conn = get_db()
    _own_alert_or_404(conn, alert_id, user)
    try:
        alerts.update(conn, user["company_id"], alert_id, user["username"], *fields)
        conn.commit()
        return alerts.as_dict(alerts.get(conn, alert_id, user["company_id"]))
    finally:
        conn.close()

@app.delete("/alerts/{alert_id}")
def delete_alert(alert_id: int, user=Depends(get_current_user)):
    conn = get_db()
    _own_alert_or_404(conn, alert_id, user)
    try:
        alerts.delete(conn, user["company_id"], alert_id)
        conn.commit()
        return {"message": "deleted"}
    finally:
        conn.close()

@app.post("/notifications/read")
def read_notifications(data: NotificationsRead, user=Depends(get_current_user)):
    """Marks the given ids read or, with no ids, all of them."""
    ids = data.ids
    conn = get_db()
    sql = "UPDATE notifications SET read_at=CURRENT_TIMESTAMP WHERE username=? AND read_at IS NULL"
    params = [user["username"]]
    if ids:
        sql += f" AND id IN ({','.join('?' * len(ids))})"
        params += ids
    changed = conn.execute(sql, params).rowcount
    conn.commit()
    conn.close()
    return {"marked": changed}

def get_issue_or_404(conn, issue_id, user):
    """The issue, only if it belongs to the user's company (else 404, like a missing one)."""
    row = conn.execute(f"SELECT {ISSUE_COLUMNS} FROM issues WHERE id=? AND company_id=?",
                       (issue_id, user.get("company_id"))).fetchone()
    if not row:
        conn.close()
        raise HTTPException(404, "Issue not found")
    return row

# Large or staff-only columns, served by /context and /hints instead.
PRIVATE_ISSUE_FIELDS = ("intake_transcript", "ai_hints", "ai_hints_at")

def public_issue(row):
    out = {k: v for k, v in dict(row).items() if k not in PRIVATE_ISSUE_FIELDS}
    out["sla"] = sla.state(row)   # met / on track / due soon / overdue, worked out now
    return out

def is_staff(user):
    return user["role"] in ("agent", "manager")

def can_see(user, row):
    """Only issues of the user's own company. Managers see all of them. Agents see the issues
    assigned to them, plus their department's issues nobody has yet (so they can take them).
    Employees see the issues they raised."""
    if "company_id" in row.keys() and row["company_id"] != user.get("company_id"):
        return False
    if user["role"] == "manager":
        return True
    if user["role"] == "agent":
        return (bool(user.get("department")) and row["department"] == user["department"]
                and row["assigned_to"] in (None, user["username"]))
    return row["raised_by"] == user["username"]

def get_visible_issue_or_404(conn, issue_id, user):
    """Like get_issue_or_404, but only for issues the user may see (see can_see).
    Returns 404 (not 403) so people can't probe which issue IDs exist."""
    row = get_issue_or_404(conn, issue_id, user)
    # Employees who said "me too" may view the issue (read only: withdraw, confirm and
    # reopen stay with the person who raised it).
    if not can_see(user, row) and not conn.execute(
            "SELECT 1 FROM acknowledgements WHERE issue_id=? AND username=?", (issue_id, user["username"])).fetchone():
        conn.close()
        raise HTTPException(404, "Issue not found")
    return row

def check_department(user, name):
    """Only the company's departments that are switched on take new issues, routing and agents."""
    if name not in taxonomy.departments(user.get("company_id")):
        raise HTTPException(422, "Unknown department")

@app.get("/")
def root():
    return {"message": "backend is running"}

@app.get("/taxonomy")
def get_taxonomy(user=Depends(get_current_user)):
    return {"departments": taxonomy.current(user.get("company_id"))}

# ---------- DEPARTMENTS (manager only) ----------
@app.get("/departments")
def list_departments(user=Depends(require_role("manager"))):
    """The departments switched on, with how many agents and open issues each has."""
    conn = get_db()
    try:
        out = []
        cid = user["company_id"]
        for name in taxonomy.departments(cid):
            agents = conn.execute("SELECT COUNT(*) FROM users WHERE company_id=? AND role='agent' AND department=? "
                                  "AND deleted_at IS NULL", (cid, name)).fetchone()[0]
            open_issues = conn.execute(f"SELECT COUNT(*) FROM issues WHERE company_id=? AND department=? "
                                       f"AND status IN {OPEN_STATUSES_SQL}", (cid, name)).fetchone()[0]
            out.append({"name": name, "agents": agents, "open_issues": open_issues,
                        "categories": len(taxonomy.categories_of(cid, name))})
        return out
    finally:
        conn.close()

@app.post("/departments")
def add_department(data: DepartmentCreate, user=Depends(require_role("manager"))):
    name = " ".join(data.name.split())
    cid = user["company_id"]
    conn = get_db()
    try:
        row = conn.execute("SELECT name, active FROM departments WHERE company_id=? AND name=?", (cid, name)).fetchone()
        if row and row["active"]:
            raise HTTPException(400, f"{row['name']} already exists")
        if row:   # removed earlier: switch it back on, with its old name and categories
            conn.execute("UPDATE departments SET active=1 WHERE company_id=? AND name=?", (cid, name))
            name = row["name"]
        else:
            conn.execute("INSERT INTO departments (company_id, name) VALUES (?,?)", (cid, name))
        taxonomy.ensure_categories(conn, cid, name)
        conn.commit()
    finally:
        conn.close()
    return {"message": f"{name} department added", "name": name}

@app.get("/departments/{name}/categories")
def department_categories(name: str, user=Depends(require_role("manager"))):
    if name not in taxonomy.departments(user["company_id"]):
        raise HTTPException(404, "Department not found")
    return taxonomy.categories_of(user["company_id"], name)

@app.put("/departments/{name}/categories")
def save_department_categories(name: str, data: dict, user=Depends(require_role("manager"))):
    """The whole list of a department's categories and their sub-categories:
    {"Hardware": ["Laptop", "Monitor"], "Other": []}. The report form, the assistant and
    routing use it at once. Existing issues keep the names they were raised with."""
    if name not in taxonomy.departments(user["company_id"]):
        raise HTTPException(404, "Department not found")
    conn = get_db()
    try:
        taxonomy.save(conn, user["company_id"], name, data)
        conn.commit()
    except ValueError as e:
        raise HTTPException(422, str(e))
    finally:
        conn.close()
    return taxonomy.categories_of(user["company_id"], name)

@app.delete("/departments/{name}")
def remove_department(name: str, user=Depends(require_role("manager"))):
    """Switches a department off. Its open issues and agents stay as they are, so
    work in progress isn't lost; it just takes no new issues, routing or agents."""
    conn = get_db()
    try:
        cid = user["company_id"]
        row = conn.execute("SELECT name FROM departments WHERE company_id=? AND name=? AND active=1",
                           (cid, name)).fetchone()
        if not row:
            raise HTTPException(404, "Department not found")
        if conn.execute("SELECT COUNT(*) FROM departments WHERE company_id=? AND active=1", (cid,)).fetchone()[0] <= 1:
            raise HTTPException(400, "Keep at least one department")
        conn.execute("UPDATE departments SET active=0 WHERE company_id=? AND name=?", (cid, name))
        conn.commit()
    finally:
        conn.close()
    return {"message": f"{row['name']} department removed"}

# ---------- MICROSOFT TEAMS (the ticket bot in each person's 1:1 Teams chat) ----------
@app.post("/api/teams/messages")
async def teams_messages(request: Request, background: BackgroundTasks):
    """Teams (or the local simulator) posts every message here. The answer goes back as a separate
    message into the person's chat, so this returns at once and the work runs in the background."""
    import teams_bot
    try:
        activity = await request.json()
    except ValueError:
        raise HTTPException(400, "Not a Teams message")
    status, reason = teams_bot.accept(request.client.host if request.client else "", activity)
    if status != 200:
        raise HTTPException(status, reason)
    background.add_task(teams_bot.handle, activity)
    return Response(status_code=200)

# ---------- WHATSAPP (the ticket bot in each person's 1:1 WhatsApp chat, Meta Cloud API) ----------
@app.get("/api/whatsapp/webhook")
def whatsapp_verify(request: Request):
    """Meta's one-time check of this address: it sends the verify word and a challenge to echo back."""
    import whatsapp_bot
    q = request.query_params
    challenge = whatsapp_bot.verify_subscription(q.get("hub.mode"), q.get("hub.verify_token"), q.get("hub.challenge"))
    if challenge is None:
        raise HTTPException(403, "Verification failed")
    return Response(challenge, media_type="text/plain")

@app.post("/api/whatsapp/webhook")
async def whatsapp_messages(request: Request, background: BackgroundTasks):
    """Meta posts every incoming WhatsApp message here, signed with the App Secret. Unsigned or wrongly
    signed calls are refused; the answer goes back as a separate message, so this returns at once."""
    import whatsapp_bot
    if not whatsapp_bot.configured():
        raise HTTPException(503, "WhatsApp isn't set up on this server")
    raw = await request.body()
    if len(raw) > 1_000_000:
        raise HTTPException(413, "Too large")
    if not whatsapp_bot.signature_ok(raw, request.headers.get("x-hub-signature-256", "")):
        raise HTTPException(401, "Bad signature")
    try:
        payload = json.loads(raw)
    except ValueError:
        raise HTTPException(400, "Not JSON")
    background.add_task(whatsapp_bot.handle, payload)
    return Response(status_code=200)

# ---------- INTAKE CHATBOT (employees only: agents and managers don't raise issues) ----------
ASSISTANT_DOWN = "The assistant is unavailable right now. Please use the form instead."

@app.post("/intake/start")
def intake_start(data: IntakeStart, user=Depends(require_role("employee"))):
    if not data.text.strip():
        raise HTTPException(422, "Please type a message")
    try:
        return intake.start(user["username"], data.text.strip())
    except intake.AssistantUnavailable as e:
        logger.warning("intake unavailable: %s", e)
        raise HTTPException(503, ASSISTANT_DOWN)

@app.post("/intake/{thread_id}/reply")
def intake_reply(thread_id: str, payload: dict, user=Depends(require_role("employee"))):
    if intake.owner(thread_id) != user["username"]:
        raise HTTPException(404, "Conversation not found. Please start again.")
    prompt = intake.view(thread_id)["prompt"]
    # Check the reply against what the assistant is currently waiting for.
    try:
        if prompt["type"] == "question" and payload.get("do"):
            # A button on one of the employee's own issues (checked again when it's done).
            if payload["do"] not in ("confirm", "reopen", "withdraw", "add_info", "keep"):
                raise HTTPException(422, "Unknown action")
            resume = {"do": payload["do"], "issue_id": payload.get("issue_id"),
                      "info": str(payload.get("info") or "")[:1000]}
        elif prompt["type"] == "question":
            resume = IntakeAnswer.model_validate(payload).answer.strip()
        elif prompt["type"] == "choose":
            resume = IntakeChoice.model_validate(payload).model_dump()
        elif prompt["type"] == "own_issue":
            resume = IntakeOwnIssue.model_validate(payload).model_dump()
        elif prompt["type"] == "alert":
            resume = IntakeAlert.model_validate(payload).model_dump()
        elif prompt["type"] == "review":
            review = IntakeReview.model_validate(payload)
            if review.action == "submit":
                d = review.draft
                if d is None:
                    raise HTTPException(422, "The issue details are missing")
                if not taxonomy.is_valid(user["company_id"], d.department, d.category, d.sub_category):
                    raise HTTPException(422, "Unknown department, category or sub-category")
            resume = review.model_dump()
        else:
            raise HTTPException(409, "This conversation has finished. Please start a new one.")
    except ValueError as e:  # pydantic.ValidationError
        raise HTTPException(422, str(e).splitlines()[0])
    try:
        return intake.reply(thread_id, resume)
    except intake.AssistantUnavailable as e:
        logger.warning("intake unavailable: %s", e)
        raise HTTPException(503, ASSISTANT_DOWN)

@app.get("/intake/chats")
def intake_chats(user=Depends(require_role("employee"))):
    """The signed-in employee's past conversations with the assistant, newest first."""
    return intake.list_chats(user["username"])

@app.delete("/intake/{thread_id}")
def intake_delete(thread_id: str, user=Depends(require_role("employee"))):
    if intake.owner(thread_id) != user["username"]:
        raise HTTPException(404, "Conversation not found.")
    intake.delete_chat(thread_id)
    return {"message": "chat deleted"}

@app.get("/intake/{thread_id}")
def intake_get(thread_id: str, user=Depends(require_role("employee"))):
    if intake.owner(thread_id) != user["username"]:
        raise HTTPException(404, "Conversation not found. Please start again.")
    return intake.view(thread_id)

@app.post("/issues/{issue_id}/acknowledge")
def acknowledge_issue(issue_id: int, user=Depends(get_current_user)):
    """'Me too': the caller is affected by this issue as well."""
    conn = get_db()
    issue = get_issue_or_404(conn, issue_id, user)
    if issue["status"] not in intake.OPEN_STATUSES:
        conn.close(); raise HTTPException(400, "Only open issues can be acknowledged")
    if issue["department"] in taxonomy.SENSITIVE_DEPARTMENTS and not is_staff(user):
        conn.close(); raise HTTPException(404, "Issue not found")
    count = store.acknowledge(conn, issue_id, user["username"])
    conn.commit(); conn.close()
    if count is None:
        raise HTTPException(400, "You raised this issue or have already acknowledged it")
    return {"message": "acknowledged", "acknowledgements": count}

# ---------- AUTH ----------
@app.post("/register")
def register(data: RegisterRequest):
    # Accounts belong to a company now: managers add their people. Self sign-up can't know the company.
    raise HTTPException(403, "Ask your company's manager for an account.")
    conn = get_db()
    # Deleted users keep their row, so their usernames count as taken too.
    if conn.execute("SELECT id FROM users WHERE username=?", (data.username,)).fetchone():
        conn.close(); raise HTTPException(400, "Username already taken")
    # Self-registration always creates an employee; only managers grant other roles.
    conn.execute("INSERT INTO users (username, password, role) VALUES (?,?,?)",
                 (data.username, hash_password(data.password), "employee"))
    conn.commit(); conn.close()
    return {"message": "user created"}

@app.post("/login")
def login(data: LoginRequest):
    conn = get_db()
    user = conn.execute("SELECT * FROM users WHERE username=? AND deleted_at IS NULL",
                        (data.username,)).fetchone()
    company_ok = bool(user) and (user["role"] == "superadmin" or conn.execute(
        "SELECT 1 FROM companies WHERE id=? AND active=1 AND deleted_at IS NULL", (user["company_id"],)).fetchone())
    conn.close()
    if not user or not verify_password(data.password, user["password"]):
        raise HTTPException(401, "Wrong username or password")
    if not company_ok:
        raise HTTPException(403, "Your company's access is switched off. Please contact us.")
    return {"token": create_token(user["username"], user["role"])}

@app.get("/me")
def me(user=Depends(get_current_user)):
    company = None
    if user["company_id"]:
        conn = get_db()
        row = conn.execute("SELECT name FROM companies WHERE id=?", (user["company_id"],)).fetchone()
        conn.close()
        company = row["name"] if row else None
    return {"username": user["username"], "role": user["role"], "department": user["department"],
            "company": company}

@app.get("/people/{username}")
def person_card(username: str, user=Depends(get_current_user)):
    """Basic work details for the name card on an issue. No contact, pay or leave data."""
    conn = get_db()
    try:
        row = conn.execute("SELECT username, role, department, deleted_at FROM users WHERE username=? AND company_id=?",
                           (username, user["company_id"])).fetchone()
        if not row:
            raise HTTPException(404, "No such person")
        prof = conn.execute("SELECT full_name, team, job_title, location FROM employee_profiles WHERE username=?",
                            (username,)).fetchone()
    finally:
        conn.close()
    prof = dict(prof) if prof else {}
    return {"username": row["username"], "role": row["role"], "department": row["department"],
            "active": row["deleted_at"] is None,
            "full_name": prof.get("full_name"), "team": prof.get("team"),
            "job_title": prof.get("job_title"), "location": prof.get("location")}

@app.put("/me/password")
def change_password(data: PasswordChange, user=Depends(get_current_user)):
    """Any user changes their own password; the current one must be given."""
    new = data.new_password
    if new.strip() != new or not new:
        raise HTTPException(422, "The new password can't start or end with a space.")
    if not (any(c.isalpha() for c in new) and any(c.isdigit() for c in new)):
        raise HTTPException(422, "Use at least one letter and one number in the new password.")
    conn = get_db()
    try:
        row = conn.execute("SELECT id, password FROM users WHERE username=? AND deleted_at IS NULL",
                           (user["username"],)).fetchone()
        # 400, not 401: a wrong current password must not sign the user out.
        if not row or not verify_password(data.current_password, row["password"]):
            raise HTTPException(400, "Your current password is not correct.")
        if verify_password(new, row["password"]):
            raise HTTPException(400, "The new password must be different from the current one.")
        conn.execute("UPDATE users SET password=? WHERE id=?", (hash_password(new), row["id"]))
        conn.commit()
    finally:
        conn.close()
    return {"message": "Password changed."}

# ---------- ISSUES ----------
@app.post("/issues")
def raise_issue(data: IssueCreate, user=Depends(require_role("employee"))):
    if not taxonomy.is_valid(user["company_id"], data.department, data.category, data.sub_category):
        raise HTTPException(422, "Unknown department, category or sub-category")
    conn = get_db()
    iid = store.create_issue(conn, user["username"], data.model_dump(), via="form")
    conn.commit(); conn.close()
    return {"message": "issue raised", "id": iid}

@app.get("/issues")
def list_issues(user=Depends(get_current_user)):
    conn = get_db()
    cid = user["company_id"]   # always within the user's own company
    if user["role"] == "manager":
        rows = conn.execute(f"SELECT {ISSUE_COLUMNS} FROM issues WHERE company_id=? ORDER BY created_at DESC",
                            (cid,)).fetchall()
    elif user["role"] == "agent":
        # Agents: their own issues, plus their department's unassigned ones (none until a manager sets it).
        rows = conn.execute(f"SELECT {ISSUE_COLUMNS} FROM issues WHERE company_id=? AND department=? "
                            "AND (assigned_to=? OR assigned_to IS NULL) ORDER BY created_at DESC",
                            (cid, user["department"], user["username"])).fetchall() if user["department"] else []
    else:
        rows = conn.execute(f"SELECT {ISSUE_COLUMNS} FROM issues WHERE company_id=? AND raised_by=? "
                            "ORDER BY created_at DESC", (cid, user["username"])).fetchall()
    conn.close()
    return [public_issue(r) for r in rows]

@app.get("/issues/{issue_id}")
def get_issue(issue_id: int, user=Depends(get_current_user)):
    conn = get_db()
    row = get_visible_issue_or_404(conn, issue_id, user)
    conn.close()
    return public_issue(row)

@app.put("/issues/{issue_id}/status")
def update_status(issue_id: int, data: StatusUpdate, user=Depends(get_current_user)):
    if user["role"] not in ("agent", "manager"):
        raise HTTPException(403, "Only agents and managers can update status")
    conn = get_db()
    issue = get_visible_issue_or_404(conn, issue_id, user)
    # Only the agent the issue is assigned to works on it; an unassigned issue is taken by the
    # agent who acts. Managers (the heads) may act on any issue without taking it over.
    manager = user["role"] == "manager"
    if not manager and issue["assigned_to"] and issue["assigned_to"] != user["username"]:
        conn.close()
        raise HTTPException(403, f"This issue is assigned to {issue['assigned_to']}. Assign it to yourself "
                                 "first, or send it to another department.")
    old = issue["status"]
    if data.status == old:
        conn.close(); raise HTTPException(400, f"The issue is already {old}.")
    if data.status == "Resolved" and not (data.note or "").strip():
        conn.close(); raise HTTPException(422, "A resolution note is required to resolve an issue.")
    # Closing is the employee's step ("It's fixed"). Agents resolve with a note instead; managers may
    # still close directly (duplicates, spam...), but only with a reason.
    if data.status == "Closed" and not manager:
        conn.close(); raise HTTPException(403, "Departments can't close tickets. Resolve it with a note: "
                                               "the employee confirms the fix, and that closes it.")
    if data.status == "Closed" and not (data.note or "").strip():
        conn.close(); raise HTTPException(422, "A reason is required to close a ticket directly.")
    conn.execute(
        "UPDATE issues SET status=?, assigned_to=?, resolution_note=COALESCE(?, resolution_note), updated_at=CURRENT_TIMESTAMP WHERE id=?",
        (data.status, issue["assigned_to"] if manager else user["username"], data.note, issue_id))
    log(conn, issue_id, user["username"], "status_changed", old, data.status, data.note)
    conn.commit(); conn.close()
    return {"message": "status updated"}

@app.post("/issues/{issue_id}/reopen")
def reopen(issue_id: int, user=Depends(get_current_user)):
    conn = get_db()
    issue = get_visible_issue_or_404(conn, issue_id, user)
    if user["role"] not in ("agent", "manager") and issue["raised_by"] != user["username"]:
        conn.close(); raise HTTPException(403, "Not allowed")
    conn.execute("UPDATE issues SET status='Reopened', updated_at=CURRENT_TIMESTAMP WHERE id=?", (issue_id,))
    log(conn, issue_id, user["username"], "reopened", issue["status"], "Reopened")
    conn.commit(); conn.close()
    return {"message": "reopened"}

@app.post("/issues/{issue_id}/withdraw")
def withdraw(issue_id: int, user=Depends(get_current_user)):
    conn = get_db()
    issue = get_issue_or_404(conn, issue_id, user)
    if issue["raised_by"] != user["username"]:
        conn.close(); raise HTTPException(403, "Only the requester can withdraw")
    conn.execute("UPDATE issues SET status='Withdrawn', updated_at=CURRENT_TIMESTAMP WHERE id=?", (issue_id,))
    log(conn, issue_id, user["username"], "withdrawn", issue["status"], "Withdrawn")
    conn.commit(); conn.close()
    return {"message": "withdrawn"}

@app.post("/issues/{issue_id}/confirm")
def confirm(issue_id: int, user=Depends(get_current_user)):
    conn = get_db()
    issue = get_issue_or_404(conn, issue_id, user)
    if issue["raised_by"] != user["username"]:
        conn.close(); raise HTTPException(403, "Only the requester can confirm")
    conn.execute("UPDATE issues SET status='Closed', updated_at=CURRENT_TIMESTAMP WHERE id=?", (issue_id,))
    log(conn, issue_id, user["username"], "confirmed_closed", issue["status"], "Closed")
    conn.commit(); conn.close()
    return {"message": "closed"}

@app.get("/common-issues")
def common_issues(user=Depends(require_role("agent", "manager"))):
    """Problems reported many times (same sub-category): agents see their department's, managers all."""
    conn = get_db()
    try:
        return common.listing(conn, user, can_see)
    finally:
        conn.close()

@app.get("/common-issues/rules")
def common_rules(user=Depends(require_role("manager"))):
    conn = get_db()
    try:
        return common.rules(conn, user["company_id"], list(taxonomy.current(user["company_id"])))
    finally:
        conn.close()

@app.put("/common-issues/rules")
def save_common_rules(data: list[CommonRule], user=Depends(require_role("manager"))):
    """How many different people, within how many hours, make a common issue, per department."""
    known = set(taxonomy.current(user["company_id"]))
    if any(r.department not in known for r in data):
        raise HTTPException(422, "Unknown department")
    conn = get_db()
    try:
        common.save_rules(conn, user["company_id"], user["username"], [r.model_dump() for r in data])
        conn.commit()
        return common.rules(conn, user["company_id"], list(known))
    finally:
        conn.close()

def _common_or_404(conn, group_id, user):
    g = common.get(conn, group_id, user["company_id"])
    if not g or (user["role"] == "agent" and g["department"] != user.get("department")):
        conn.close(); raise HTTPException(404, "Common issue not found")
    return g

@app.get("/common-issues/{group_id}/alert-draft")
def common_alert_draft(group_id: int, user=Depends(require_role("agent", "manager"))):
    conn = get_db()
    try:
        g = _common_or_404(conn, group_id, user)
        return {**common.suggested_alert(g), "reporters": len(common.reporters(conn, g))}
    finally:
        conn.close()

@app.post("/common-issues/{group_id}/alert")
def common_raise_alert(group_id: int, data: AlertIn, user=Depends(require_role("agent", "manager"))):
    """Posts a department alert for a common issue (the usual alert: bell for employees and the
    department's agents), and emails it to everyone who reported the problem."""
    conn = get_db()
    g = _common_or_404(conn, group_id, user)
    data.department = g["department"]
    fields = _alert_fields(data, user)
    try:
        alert_id = alerts.create(conn, user["company_id"], user["username"], *fields)
        common.link_alert(conn, group_id, alert_id)
        people = common.reporters(conn, g)
        conn.commit()
        emailed = common.email_alert(people, g["department"], fields[1], fields[2])
        return {"alert_id": alert_id, "emailed": emailed, "mail_configured": mailer.configured()}
    finally:
        conn.close()

@app.post("/common-issues/{group_id}/close")
def common_close(group_id: int, user=Depends(require_role("agent", "manager"))):
    """Ends a common issue by hand. Agents: their own department's. Its issues are not changed."""
    conn = get_db()
    g = _common_or_404(conn, group_id, user)
    try:
        if g["ended_at"]:
            raise HTTPException(400, "This common issue has already ended")
        common.close(conn, group_id, user["username"])
        conn.commit()
        return {"message": "closed"}
    finally:
        conn.close()

@app.get("/nav-counts")
def nav_counts(user=Depends(require_role("agent", "manager"))):
    """The numbers on the sidebar: new issues and new common issues since the user last looked."""
    conn = get_db()
    try:
        out = common.new_counts(conn, user)
        conn.commit()
        return out
    finally:
        conn.close()

@app.post("/seen/{page}")
def mark_page_seen(page: str, user=Depends(require_role("agent", "manager"))):
    if page not in ("issues", "common"):
        raise HTTPException(404, "Unknown page")
    conn = get_db()
    try:
        common.mark_seen(conn, user["username"], page)
        conn.commit()
        return {"message": "seen"}
    finally:
        conn.close()

@app.put("/issues/{issue_id}/route")
def route(issue_id: int, data: RouteUpdate, user=Depends(get_current_user)):
    if user["role"] not in ("agent", "manager"):
        raise HTTPException(403, "Only agents and managers can send an issue to another department")
    check_department(user, data.department)
    conn = get_db()
    issue = get_visible_issue_or_404(conn, issue_id, user)
    if data.department == issue["department"]:
        conn.close(); raise HTTPException(400, "The issue is already with that department")
    # The issue leaves this agent's queue and goes to the new department's agents.
    conn.execute("UPDATE issues SET department=?, assigned_to=NULL, status='Open', updated_at=CURRENT_TIMESTAMP WHERE id=?",
                 (data.department, issue_id))
    log(conn, issue_id, user["username"], "routed", issue["department"], data.department)
    store.auto_assign(conn, issue_id, data.department)
    conn.commit(); conn.close()
    return {"message": "routed"}

@app.get("/issues/{issue_id}/assignees")
def assignees(issue_id: int, user=Depends(require_role("agent", "manager"))):
    """Agents who can take this issue: the active agents of its department."""
    conn = get_db()
    issue = get_visible_issue_or_404(conn, issue_id, user)
    rows = conn.execute("SELECT username FROM users WHERE company_id=? AND role='agent' AND department=? "
                        "AND deleted_at IS NULL ORDER BY username", (user["company_id"], issue["department"])).fetchall()
    conn.close()
    return [r["username"] for r in rows]

@app.put("/issues/{issue_id}/assign")
def assign(issue_id: int, data: AssignUpdate, user=Depends(get_current_user)):
    if user["role"] not in ("agent", "manager"):
        raise HTTPException(403, "Not allowed")
    conn = get_db()
    issue = get_visible_issue_or_404(conn, issue_id, user)
    # Issues go only to agents of the department that owns them.
    if not conn.execute("SELECT id FROM users WHERE username=? AND company_id=? AND role='agent' AND department=? "
                        "AND deleted_at IS NULL", (data.assigned_to, user["company_id"], issue["department"])).fetchone():
        conn.close()
        raise HTTPException(400, f"No active {issue['department']} agent with that username")
    conn.execute("UPDATE issues SET assigned_to=?, updated_at=CURRENT_TIMESTAMP WHERE id=?",
                 (data.assigned_to, issue_id))
    log(conn, issue_id, user["username"], "assigned", None, data.assigned_to)
    conn.commit(); conn.close()
    return {"message": "assigned"}

# ---------- AGENT CONTEXT ----------
URGENCY_TEXT = {"blocked": "Can't work at all", "degraded": "Working slowly or partly",
                "minor": "Inconvenience / has a workaround", "request": "Request, no immediate effect"}
SCOPE_TEXT = {"one_person": "Just them", "team": "Their team", "department": "Their department",
              "organisation": "The whole company"}

def _json_list(value):
    try:
        out = json.loads(value) if value else []
        return out if isinstance(out, list) else []
    except ValueError:
        return []

@app.get("/issues/{issue_id}/context")
def issue_context(issue_id: int, user=Depends(require_role("agent", "manager"))):
    """For staff: who raised the issue, their history, and what they did with the assistant."""
    conn = get_db()
    issue = get_visible_issue_or_404(conn, issue_id, user)
    who = issue["raised_by"]
    account = conn.execute("SELECT role, deleted_at FROM users WHERE username=?", (who,)).fetchone()
    counts = conn.execute(
        """SELECT COUNT(*) AS total,
                  SUM(status IN ('Open','Acknowledged','Working','Reopened')) AS open,
                  SUM(status IN ('Resolved','Closed')) AS resolved
           FROM issues WHERE raised_by=?""", (who,)).fetchone()
    recent = conn.execute(
        """SELECT id, title, department, status, priority, created_at FROM issues
           WHERE raised_by=? AND id<>? ORDER BY created_at DESC, id DESC LIMIT 5""", (who, issue_id)).fetchall()
    self_solved = conn.execute(
        "SELECT COUNT(*) FROM intake_outcomes WHERE username=? AND outcome='solved'", (who,)).fetchone()[0]
    affected = [r["username"] for r in conn.execute(
        "SELECT username FROM acknowledgements WHERE issue_id=? ORDER BY created_at", (issue_id,))]
    conn.close()

    original = issue["intake_original"]
    if original and original.startswith("Employee's description: "):   # older rows kept a prefix
        original = original[len("Employee's description: "):]
    transcript = _json_list(issue["intake_transcript"])
    return {
        "requester": {
            "username": who,
            "role": account["role"] if account else None,
            "active": bool(account) and account["deleted_at"] is None,
            "issues_total": counts["total"] or 0,
            "issues_open": counts["open"] or 0,
            "issues_resolved": counts["resolved"] or 0,
            "solved_with_assistant": self_solved,
            "recent_issues": [dict(r) for r in recent],
        },
        "intake": {
            "via": "assistant" if (original or transcript) else "form",
            "original_text": original,
            "actions_taken": _json_list(issue["actions_taken"]),
            "priority_suggested": issue["priority_suggested"],
            "priority_reason": issue["priority_reason"],
            "priority_changed": bool(issue["priority_suggested"]) and issue["priority_suggested"] != issue["priority"],
            "urgency": URGENCY_TEXT.get(issue["urgency"]),
            "scope": SCOPE_TEXT.get(issue["scope"]),
            "transcript": transcript,
        },
        "affected_users": affected,
    }

def _hints_response(row_hints, at):
    return {"hints": json.loads(row_hints) if row_hints else None, "generated_at": at}

_hint_locks = {}
_hint_locks_guard = threading.Lock()


def _hint_lock(issue_id):
    with _hint_locks_guard:
        return _hint_locks.setdefault(issue_id, threading.Lock())


def _ai_busy_message(e, what):
    if isinstance(e, intake.AIRateLimited):
        return f"The AI's free-plan limit was reached. {what} will work again {e.wait_text()}."
    return None


@app.get("/issues/{issue_id}/hints")
def issue_hints(issue_id: int, refresh: bool = False, user=Depends(require_role("agent", "manager"))):
    """AI hints for the agent. Made once and cached; refresh=true makes them again.

    One AI call per issue at a time: requests that arrive together (two tabs, or
    React running the page's effect twice in development) wait for the first one
    and get its saved hints instead of each spending tokens."""
    conn = get_db()
    issue = dict(get_visible_issue_or_404(conn, issue_id, user))
    conn.close()

    def saved():
        c = get_db()
        row = c.execute("SELECT * FROM issues WHERE id=?", (issue_id,)).fetchone()
        c.close()
        return dict(row)

    if issue["ai_hints"] and not refresh and not agent_assist.is_stale(issue["ai_hints"], issue):
        return _hints_response(issue["ai_hints"], issue["ai_hints_at"])

    lock = _hint_lock(issue_id)
    waited = not lock.acquire(blocking=False)
    if waited:
        lock.acquire()
    try:
        if waited:   # another request just made them: use those
            current = saved()
            if current["ai_hints"] and not agent_assist.is_stale(current["ai_hints"], current):
                return _hints_response(current["ai_hints"], current["ai_hints_at"])
        try:
            hints = agent_assist.generate(issue)
        except intake.AssistantUnavailable as e:
            logger.warning("hints unavailable: %s", e)
            busy = _ai_busy_message(e, "Hints")
            raise HTTPException(429 if busy else 503,
                                busy or "AI hints are unavailable right now. Please try again later.")
        conn = get_db()
        conn.execute("UPDATE issues SET ai_hints=?, ai_hints_at=CURRENT_TIMESTAMP WHERE id=?",
                     (json.dumps(hints, ensure_ascii=False), issue_id))
        conn.commit()
        at = conn.execute("SELECT ai_hints_at FROM issues WHERE id=?", (issue_id,)).fetchone()[0]
        conn.close()
        return {"hints": hints, "generated_at": at}
    finally:
        lock.release()

CLOSED_STATUSES = ("Resolved", "Closed", "Withdrawn")

@app.post("/issues/{issue_id}/resolution/chat")
def resolution_chat(issue_id: int, data: resolution_assist.ResolutionChatRequest,
                    user=Depends(require_role("agent", "manager"))):
    """The agent describes how they fixed the issue; the assistant asks short questions,
    then returns a summary and a resolution note to review. Doesn't change the issue."""
    conn = get_db()
    issue = dict(get_visible_issue_or_404(conn, issue_id, user))
    conn.close()
    if issue["status"] in CLOSED_STATUSES:
        raise HTTPException(400, f"This issue is already {issue['status']}.")
    try:
        hints = json.loads(issue["ai_hints"]) if issue["ai_hints"] else None
    except ValueError:
        hints = None
    try:
        return resolution_assist.step(issue, hints, data)
    except intake.AssistantUnavailable as e:
        logger.warning("resolution chat unavailable: %s", e)
        busy = _ai_busy_message(e, "The assistant")
        raise HTTPException(503, (busy + " You can write the note yourself instead.") if busy
                            else "The assistant is unavailable right now. Write the note yourself instead.")

# ---------- DEPARTMENT ASSISTANT (agents and managers) ----------
class AgentBotTurn(BaseModel):
    role: str = Field(max_length=10)
    text: str = Field(max_length=1000)

class AgentBotMessage(BaseModel):
    text: str = Field(min_length=1, max_length=500)
    history: list[AgentBotTurn] = Field(default_factory=list, max_length=8)   # the last few messages
    context_ids: list[int] = Field(default_factory=list, max_length=25)       # issues the chat was just about
    tz_offset: int = Field(default=0, ge=-720, le=840)                       # agent's time zone, minutes east of UTC
    from_button: bool = False                                                # one of the assistant's own buttons

@app.post("/agent-bot/message")
def agent_bot_message(data: AgentBotMessage, user=Depends(require_role("agent", "manager"))):
    """Understands one message (the LLM reads typed messages; the app's own buttons use patterns) and
    answers with text, issues and suggestions. Changes nothing: the page acts through the normal
    endpoints after the agent clicks."""
    conn = get_db()
    try:
        return agent_bot.handle(conn, dict(user), data.text.strip(),
                                [h.model_dump() for h in data.history], data.context_ids, data.tz_offset,
                                data.from_button)
    finally:
        conn.close()

@app.get("/agent-bot/related/{issue_id}")
def agent_bot_related(issue_id: int, user=Depends(require_role("agent", "manager"))):
    """Open issues that look like the same problem as this one, that this user may act on."""
    conn = get_db()
    try:
        get_visible_issue_or_404(conn, issue_id, user)
        return agent_bot.related(conn, dict(user), issue_id)
    finally:
        conn.close()

class AgentChatSave(BaseModel):
    title: str = Field(default="", max_length=200)
    data: dict = Field(default_factory=dict)

@app.get("/agent-bot/chats")
def agent_chat_list(user=Depends(require_role("agent", "manager"))):
    """The agent's saved assistant chats, newest first."""
    conn = get_db()
    try:
        return agent_chats.listing(conn, user["username"])
    finally:
        conn.close()

@app.post("/agent-bot/chats")
def agent_chat_create(data: AgentChatSave, user=Depends(require_role("agent", "manager"))):
    conn = get_db()
    try:
        chat_id = agent_chats.create(conn, user["username"], data.title, data.data)
        conn.commit()
        return {"id": chat_id}
    except ValueError as e:
        raise HTTPException(413, str(e))
    finally:
        conn.close()

@app.get("/agent-bot/chats/{chat_id}")
def agent_chat_get(chat_id: int, user=Depends(require_role("agent", "manager"))):
    conn = get_db()
    try:
        chat = agent_chats.get(conn, user["username"], chat_id)
    finally:
        conn.close()
    if not chat:
        raise HTTPException(404, "Chat not found")
    return chat

@app.put("/agent-bot/chats/{chat_id}")
def agent_chat_save(chat_id: int, data: AgentChatSave, user=Depends(require_role("agent", "manager"))):
    conn = get_db()
    try:
        if not agent_chats.save(conn, user["username"], chat_id, data.title, data.data):
            raise HTTPException(404, "Chat not found")
        conn.commit()
        return {"message": "saved"}
    except ValueError as e:
        raise HTTPException(413, str(e))
    finally:
        conn.close()

@app.delete("/agent-bot/chats/{chat_id}")
def agent_chat_delete(chat_id: int, user=Depends(require_role("agent", "manager"))):
    """Deletes one of the agent's own chats (only the chat; issues are not touched)."""
    conn = get_db()
    try:
        if not agent_chats.delete(conn, user["username"], chat_id):
            raise HTTPException(404, "Chat not found")
        conn.commit()
        return {"message": "deleted"}
    finally:
        conn.close()

@app.get("/agent-bot/issue/{issue_id}")
def agent_bot_issue(issue_id: int, user=Depends(require_role("agent", "manager"))):
    """Everything about one issue, for the assistant's full-details pop-up."""
    conn = get_db()
    try:
        return agent_bot.details(conn, get_visible_issue_or_404(conn, issue_id, user))
    finally:
        conn.close()

@app.get("/issues/{issue_id}/activity")
def get_activity(issue_id: int, user=Depends(get_current_user)):
    conn = get_db()
    get_visible_issue_or_404(conn, issue_id, user)
    rows = conn.execute("SELECT * FROM activity WHERE issue_id=? ORDER BY created_at ASC", (issue_id,)).fetchall()
    conn.close()
    return [dict(r) for r in rows]

# ---------- SLA ----------
@app.get("/sla/targets")
def sla_targets(user=Depends(get_current_user)):
    conn = get_db()
    t = sla.targets(conn, user["company_id"])
    conn.close()
    return [{"priority": p, "response_minutes": r, "resolve_minutes": f} for p, (r, f) in t.items()]

@app.put("/sla/targets")
def update_sla_targets(data: list[SlaTarget], user=Depends(require_role("manager"))):
    """New targets apply to issues raised from now on; running deadlines are kept."""
    for t in data:
        if t.resolve_minutes < t.response_minutes:
            raise HTTPException(422, f"{t.priority}: the fix can't be due before the first response.")
    conn = get_db()
    conn.executemany("INSERT INTO sla_targets (company_id, priority, response_minutes, resolve_minutes) "
                     "VALUES (?,?,?,?) ON CONFLICT(company_id, priority) DO UPDATE SET "
                     "response_minutes=excluded.response_minutes, resolve_minutes=excluded.resolve_minutes",
                     [(user["company_id"], t.priority, t.response_minutes, t.resolve_minutes) for t in data])
    conn.commit(); conn.close()
    return {"message": "saved"}

@app.get("/sla/report")
def sla_report(days: int = 30, user=Depends(require_role("agent", "manager"))):
    """SLA met % per department and per agent for issues raised in the last `days` days,
    plus the issues overdue right now. Agents see their own department only."""
    days = max(1, min(days, 365))
    where, args = ("company_id=? AND created_at >= datetime('now', ?) AND resolve_due_at IS NOT NULL",
                   [user["company_id"], f"-{days} days"])
    if user["role"] == "agent":
        where += " AND department=?"; args.append(user["department"])
    conn = get_db()
    rows = conn.execute(f"SELECT {ISSUE_COLUMNS} FROM issues WHERE {where}", args).fetchall()
    conn.close()
    def summary(group):
        out = {}
        for r in rows:
            key = r[group] or "Not assigned"
            s = sla.state(r)
            g = out.setdefault(key, {"name": key, "issues": 0, "response_met": 0, "response_done": 0,
                                     "resolve_met": 0, "resolve_done": 0, "overdue": 0})
            g["issues"] += 1
            for clock in ("response", "resolve"):
                st = s[clock]["status"]
                if st in ("met", "met_late"):
                    g[f"{clock}_done"] += 1
                    g[f"{clock}_met"] += st == "met"
                elif st == "overdue":   # missed and still open: counts as missed already
                    g[f"{clock}_done"] += 1
            g["overdue"] += any(s[c]["status"] == "overdue" for c in ("response", "resolve"))
        for g in out.values():
            for clock in ("response", "resolve"):
                g[f"{clock}_pct"] = round(100 * g[f"{clock}_met"] / g[f"{clock}_done"]) if g[f"{clock}_done"] else None
        return sorted(out.values(), key=lambda g: g["name"])
    overdue = [{"id": r["id"], "title": r["title"], "department": r["department"], "priority": r["priority"],
                "assigned_to": r["assigned_to"], "sla": sla.state(r)} for r in rows
               if any(sla.state(r)[c]["status"] == "overdue" for c in ("response", "resolve"))
               and can_see(user, r)]   # agents: only their own (and unassigned) issues by name
    return {"days": days, "by_department": summary("department"), "by_agent": summary("assigned_to"),
            "overdue": overdue}

# ---------- IMAGES (an optional photo or screenshot with an issue) ----------
IMAGE_TYPES = {  # allowed type -> how the file must start (checked, not trusted from the browser)
    "image/png": (b"\x89PNG\r\n\x1a\n",), "image/jpeg": (b"\xff\xd8\xff",),
    "image/gif": (b"GIF87a", b"GIF89a"), "image/webp": (b"RIFF",),
}
MAX_IMAGE_BYTES = 5 * 1024 * 1024

@app.post("/uploads")
async def upload_image(request: Request, user=Depends(require_role("employee"))):
    """The image is the request body, its type the Content-Type header. Returns an id to send
    with the new issue (attachment_ids). Unused uploads are removed after a day."""
    mime = (request.headers.get("content-type") or "").split(";")[0].strip().lower()
    if mime not in IMAGE_TYPES:
        raise HTTPException(415, "Only PNG, JPG, GIF or WebP images can be attached.")
    size = int(request.headers.get("content-length") or 0)
    if size > MAX_IMAGE_BYTES:
        raise HTTPException(413, "The image is too large. The limit is 5 MB.")
    data = await request.body()
    if not data:
        raise HTTPException(422, "The image is empty.")
    if len(data) > MAX_IMAGE_BYTES:
        raise HTTPException(413, "The image is too large. The limit is 5 MB.")
    if not data.startswith(IMAGE_TYPES[mime]) or (mime == "image/webp" and data[8:12] != b"WEBP"):
        raise HTTPException(415, "That file is not a valid image.")
    conn = get_db()
    conn.execute("DELETE FROM attachments WHERE issue_id IS NULL AND created_at < datetime('now','-1 day')")
    cur = conn.execute("INSERT INTO attachments (uploaded_by, mime, size, data) VALUES (?,?,?,?)",
                       (user["username"], mime, len(data), data))
    conn.commit(); conn.close()
    return {"id": cur.lastrowid, "mime": mime, "size": len(data)}

@app.get("/issues/{issue_id}/attachments")
def list_attachments(issue_id: int, user=Depends(get_current_user)):
    conn = get_db()
    get_visible_issue_or_404(conn, issue_id, user)
    rows = conn.execute("SELECT id, mime, size, uploaded_by, created_at FROM attachments WHERE issue_id=? ORDER BY id",
                        (issue_id,)).fetchall()
    conn.close()
    return [dict(r) for r in rows]

@app.get("/attachments/{attachment_id}")
def get_attachment(attachment_id: int, user=Depends(get_current_user)):
    """The image itself, for whoever may see its issue (or the uploader, before it is raised)."""
    conn = get_db()
    row = conn.execute("SELECT issue_id, uploaded_by, mime, data FROM attachments WHERE id=?", (attachment_id,)).fetchone()
    if not row:
        conn.close(); raise HTTPException(404, "Image not found")
    if row["issue_id"] is None:
        if row["uploaded_by"] != user["username"]:
            conn.close(); raise HTTPException(404, "Image not found")
    else:
        get_visible_issue_or_404(conn, row["issue_id"], user)
    conn.close()
    return Response(row["data"], media_type=row["mime"],
                    headers={"Cache-Control": "private, max-age=3600", "X-Content-Type-Options": "nosniff",
                             "Content-Disposition": "inline"})

# ---------- ISSUE CHAT (employee <-> department) ----------
def _chat_issue_or_404(conn, issue_id, user):
    """The chat is between the employee who raised the issue and the department's staff
    (its agents, and managers). People who only said "me too" can't read it."""
    issue = get_visible_issue_or_404(conn, issue_id, user)
    if user["role"] == "employee" and issue["raised_by"] != user["username"]:
        conn.close(); raise HTTPException(404, "Issue not found")
    return issue

@app.get("/issues/{issue_id}/comments")
def list_comments(issue_id: int, user=Depends(get_current_user)):
    conn = get_db()
    _chat_issue_or_404(conn, issue_id, user)
    rows = conn.execute(
        "SELECT c.id, c.author, c.body, c.created_at, COALESCE(u.role, '') AS author_role "
        "FROM comments c LEFT JOIN users u ON u.username = c.author "
        "WHERE c.issue_id=? ORDER BY c.id ASC", (issue_id,)).fetchall()
    conn.close()
    return [dict(r) for r in rows]

@app.post("/issues/{issue_id}/comments")
def add_comment(issue_id: int, data: CommentCreate, user=Depends(get_current_user)):
    body = data.body.strip()
    if not body:
        raise HTTPException(422, "Write a message first.")
    conn = get_db()
    issue = _chat_issue_or_404(conn, issue_id, user)
    if issue["status"] in ("Closed", "Withdrawn"):
        conn.close(); raise HTTPException(400, f"This issue is {issue['status'].lower()}, so the chat is closed.")
    cur = conn.execute("INSERT INTO comments (issue_id, author, body) VALUES (?,?,?)",
                       (issue_id, user["username"], body))
    notify.record(conn, issue_id, user["username"], "commented", note=body[:300])
    conn.commit(); conn.close()
    return {"message": "sent", "id": cur.lastrowid}

# ---------- USERS (manager only) ----------
@app.get("/users")
def list_users(user=Depends(require_role("manager"))):
    conn = get_db()
    rows = conn.execute("SELECT id, username, email, mobile, role, department, "
                        "COALESCE(available, 1) AS available, teams_upn, "
                        "(teams_aad_id IS NOT NULL) AS teams_linked FROM users "
                        "WHERE deleted_at IS NULL AND role != 'superadmin' AND company_id=? ORDER BY id",
                        (user["company_id"],)).fetchall()
    import whatsapp_bot
    problems = whatsapp_bot.mobile_problems(conn, user["company_id"])   # numbers the WhatsApp bot can't use
    conn.close()
    return [{**dict(r), "mobile_problem": problems.get(r["id"])} for r in rows]

@app.get("/users/email-status")
def email_status(user=Depends(require_role("manager"))):
    """Whether the server can email sign-in details, so the Admin page can say so up front."""
    return {"configured": mailer.configured()}

def clean_mobile(value):
    return " ".join(value.split())

def clean_teams_upn(value):
    """The Teams sign-in as stored: trimmed, lower case; None when empty."""
    return (value or "").strip().lower() or None

def teams_upn_taken(conn, upn, except_id=None):
    return bool(upn) and bool(conn.execute(
        "SELECT 1 FROM users WHERE lower(teams_upn)=? AND deleted_at IS NULL AND id IS NOT ?",
        (upn, except_id)).fetchone())

def email_taken(conn, email, role, except_id=None):
    """An employee needs an email of their own. Staff (agents and managers) may share one,
    e.g. a team inbox, but not with an employee."""
    rows = conn.execute("SELECT id, role FROM users WHERE lower(email)=? AND deleted_at IS NULL AND id IS NOT ?",
                        (email, except_id)).fetchall()
    if role == "employee":
        return bool(rows)
    return any(r["role"] == "employee" for r in rows)

@app.put("/users/{user_id}")
def update_user(user_id: int, data: UserUpdate, user=Depends(require_role("manager"))):
    email, mobile = data.email.strip().lower(), clean_mobile(data.mobile)
    conn = get_db()
    try:
        target = conn.execute("SELECT username, role, teams_upn FROM users WHERE id=? AND deleted_at IS NULL "
                              "AND role != 'superadmin' AND company_id=?", (user_id, user["company_id"])).fetchone()
        if not target:
            raise HTTPException(404, "User not found")
        if email_taken(conn, email, target["role"], except_id=user_id):
            raise HTTPException(400, "Another user already has this email")
        conn.execute("UPDATE users SET email=?, mobile=? WHERE id=?", (email, mobile, user_id))
        if "teams_upn" in data.model_fields_set:
            upn = clean_teams_upn(data.teams_upn)
            if teams_upn_taken(conn, upn, except_id=user_id):
                raise HTTPException(400, "Another user already has this Teams account")
            if upn != (target["teams_upn"] or None):
                # A different Teams account: forget the old link; the new one links on its first message.
                conn.execute("UPDATE users SET teams_upn=?, teams_aad_id=NULL WHERE id=?", (upn, user_id))
        conn.commit()
    finally:
        conn.close()
    return {"message": f"{target['username']} updated"}

@app.post("/users/{user_id}/reset-password")
def reset_password(user_id: int, user=Depends(require_role("manager"))):
    """New random password, emailed to the user when email is set up; also returned once."""
    conn = get_db()
    try:
        target = conn.execute("SELECT username, email FROM users WHERE id=? AND deleted_at IS NULL AND role != 'superadmin' "
                              "AND company_id=?", (user_id, user["company_id"])).fetchone()
        if not target:
            raise HTTPException(404, "User not found")
        password = generate_password()
        conn.execute("UPDATE users SET password=? WHERE id=?", (hash_password(password), user_id))
        conn.commit()
    finally:
        conn.close()
    sent, problem = mailer.send_login_details(target["email"], target["username"], password, reason="reset")
    return {"message": "password reset", "username": target["username"], "email": target["email"],
            "password": password, "emailed": sent, "email_problem": problem}

OPEN_STATUSES_SQL = "('Open','Acknowledged','Working','Reopened')"

def unassign_open_issues(conn, username, keep_department=None):
    """When an agent leaves a department, their open issues there go back to the queue."""
    if keep_department:
        conn.execute(f"UPDATE issues SET assigned_to=NULL WHERE assigned_to=? AND department<>? "
                     f"AND status IN {OPEN_STATUSES_SQL}", (username, keep_department))
    else:
        conn.execute(f"UPDATE issues SET assigned_to=NULL WHERE assigned_to=? AND status IN {OPEN_STATUSES_SQL}",
                     (username,))

@app.post("/users")
def create_user(data: UserCreate, user=Depends(require_role("manager"))):
    department = None
    if data.role == "agent":
        if not data.department:
            raise HTTPException(422, "Choose the department this agent works for")
        check_department(user, data.department)
        department = data.department
    email, mobile = data.email.strip().lower(), clean_mobile(data.mobile)
    conn = get_db()
    try:
        if conn.execute("SELECT id FROM users WHERE username=?", (data.username,)).fetchone():
            raise HTTPException(400, "Username already taken")
        if email_taken(conn, email, data.role):
            raise HTTPException(400, "Another user already has this email")
        upn = clean_teams_upn(data.teams_upn)
        if teams_upn_taken(conn, upn):
            raise HTTPException(400, "Another user already has this Teams account")
        password = generate_password()
        conn.execute("INSERT INTO users (username, email, mobile, password, role, department, company_id, teams_upn) "
                     "VALUES (?,?,?,?,?,?,?,?)", (data.username, email, mobile, hash_password(password), data.role,
                                                  department, user["company_id"], upn))
        conn.commit()
    finally:
        conn.close()
    # Email the sign-in details; the password is also returned once, in case the email fails.
    sent, problem = mailer.send_login_details(email, data.username, password, reason="created")
    return {"message": "user created", "username": data.username, "email": email, "password": password,
            "emailed": sent, "email_problem": problem}

PASSWORD_CHARS = "abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789"   # no 0/O, 1/l/I

def generate_password(length=12):
    """Random password that is easy to read out: letters and digits, at least one of each."""
    while True:
        pw = "".join(secrets.choice(PASSWORD_CHARS) for _ in range(length))
        if any(c.isdigit() for c in pw) and any(c.isupper() for c in pw) and any(c.islower() for c in pw):
            return pw

@app.put("/users/{user_id}/department")
def update_department(user_id: int, data: DepartmentUpdate, user=Depends(require_role("manager"))):
    check_department(user, data.department)
    conn = get_db()
    try:
        target = conn.execute("SELECT username, role FROM users WHERE id=? AND deleted_at IS NULL AND role != 'superadmin' "
                              "AND company_id=?", (user_id, user["company_id"])).fetchone()
        if not target:
            raise HTTPException(404, "User not found")
        if target["role"] != "agent":
            raise HTTPException(400, "Only agents belong to a department")
        conn.execute("UPDATE users SET department=? WHERE id=?", (data.department, user_id))
        unassign_open_issues(conn, target["username"], keep_department=data.department)
        conn.commit()
    finally:
        conn.close()
    return {"message": f"{target['username']} now works for {data.department}"}

@app.put("/users/{user_id}/availability")
def update_availability(user_id: int, data: AvailabilityUpdate, user=Depends(require_role("manager"))):
    """Managers mark an agent available or away. Away agents get no new issues automatically;
    what they already have stays with them, and they can still be assigned by hand."""
    conn = get_db()
    try:
        target = conn.execute("SELECT username, role FROM users WHERE id=? AND deleted_at IS NULL AND role != 'superadmin' "
                              "AND company_id=?", (user_id, user["company_id"])).fetchone()
        if not target:
            raise HTTPException(404, "User not found")
        if target["role"] != "agent":
            raise HTTPException(400, "Only agents have an availability")
        conn.execute("UPDATE users SET available=? WHERE id=?", (1 if data.available else 0, user_id))
        conn.commit()
    finally:
        conn.close()
    state = "available" if data.available else "unavailable"
    return {"message": f"{target['username']} is now {state}", "available": data.available}

@app.put("/users/{user_id}/role")
def update_role(user_id: int, data: RoleUpdate, user=Depends(require_role("manager"))):
    conn = get_db()
    try:
        target = conn.execute("SELECT username, role, email FROM users WHERE id=? AND deleted_at IS NULL AND role != 'superadmin' "
                              "AND company_id=?", (user_id, user["company_id"])).fetchone()
        if not target:
            raise HTTPException(404, "User not found")
        if data.role == "employee" and target["email"] and email_taken(conn, target["email"].lower(), "employee", except_id=user_id):
            raise HTTPException(400, "This user shares their email with other staff. Give them their own email first.")
        if target["role"] == "manager" and data.role != "manager":
            if target["username"] == user["username"]:
                raise HTTPException(400, "You cannot remove your own manager role")
            managers = conn.execute(
                "SELECT COUNT(*) FROM users WHERE role='manager' AND company_id=? AND deleted_at IS NULL",
                (user["company_id"],)).fetchone()[0]
            if managers <= 1:
                raise HTTPException(400, "The last manager cannot be demoted")
        if data.role == "agent":
            # Becoming an agent: take the department given, if any. Without one the
            # agent sees no issues until a manager sets it.
            if data.department:
                check_department(user, data.department)
            conn.execute("UPDATE users SET role='agent', department=COALESCE(?, department) WHERE id=?",
                         (data.department, user_id))
        else:
            conn.execute("UPDATE users SET role=?, department=NULL WHERE id=?", (data.role, user_id))
            if target["role"] == "agent":
                unassign_open_issues(conn, target["username"])
        conn.commit()
    finally:
        conn.close()
    return {"message": "role updated"}

# ---------- ANALYTICS (agent / manager) ----------
@app.get("/analytics")
def analytics(user=Depends(require_role("agent", "manager"))):
    conn = get_db()
    cid = user["company_id"]
    if user["role"] == "agent":   # an agent's numbers cover their own department
        rows = conn.execute("SELECT status, department, priority FROM issues WHERE company_id=? AND department=?",
                            (cid, user["department"])).fetchall() if user["department"] else []
    else:
        rows = conn.execute("SELECT status, department, priority FROM issues WHERE company_id=?", (cid,)).fetchall()
    conn.close()
    issues = [dict(r) for r in rows]
    def counts(field):
        out = {}
        for i in issues:
            out[i[field]] = out.get(i[field], 0) + 1
        return out
    return {"total": len(issues), "by_status": counts("status"),
            "by_department": counts("department"), "by_priority": counts("priority")}


@app.get("/analytics/timings")
def analytics_timings(user=Depends(require_role("agent", "manager"))):
    """Per issue, from its history: when staff first acted on it, when it was
    first resolved, and how often it was reopened, moved or confirmed with
    "Me too". Same visibility as /analytics: agents get their department only."""
    conn = get_db()
    where, args = (("WHERE i.company_id=? AND i.department=?", (user["company_id"], user["department"]))
                   if user["role"] == "agent" else ("WHERE i.company_id=?", (user["company_id"],)))
    if user["role"] == "agent" and not user["department"]:
        conn.close()
        return []
    rows = conn.execute(f"""
        SELECT i.id,
               MIN(CASE WHEN a.action IN ('status_changed','assigned','routed') AND a.actor != i.raised_by
                        THEN a.created_at END)                                     AS first_response_at,
               MIN(CASE WHEN a.to_status = 'Resolved' THEN a.created_at END)       AS resolved_at,
               SUM(CASE WHEN a.action = 'reopened' THEN 1 ELSE 0 END)              AS reopens,
               SUM(CASE WHEN a.action = 'routed' THEN 1 ELSE 0 END)                AS moves,
               SUM(CASE WHEN a.action = 'acknowledged' THEN 1 ELSE 0 END)          AS me_too
        FROM issues i LEFT JOIN activity a ON a.issue_id = i.id
        {where}
        GROUP BY i.id""", args).fetchall()
    conn.close()
    return [dict(r) for r in rows]




@app.delete("/users/{user_id}")
def delete_user(
    user_id: int,
    current_user=Depends(require_role("manager"))
):
    conn = get_db()
    cursor = conn.cursor()

    try:
        cursor.execute(
            "SELECT id, username, role FROM users WHERE id = ? AND deleted_at IS NULL AND role != 'superadmin' "
            "AND company_id = ?",
            (user_id, current_user["company_id"])
        )
        user = cursor.fetchone()

        if not user:
            raise HTTPException(
                status_code=404,
                detail="User not found."
            )

        username = user["username"]

        # Prevent deleting the currently logged-in manager.
        if username == current_user["username"]:
            raise HTTPException(
                status_code=400,
                detail="You cannot delete your own account."
            )

        # Prevent deleting the last manager.
        if user["role"] == "manager":
            cursor.execute(
                "SELECT COUNT(*) AS count FROM users WHERE role = 'manager' AND deleted_at IS NULL AND company_id = ?",
                (current_user["company_id"],)
            )
            manager_count = cursor.fetchone()["count"]

            if manager_count <= 1:
                raise HTTPException(
                    status_code=400,
                    detail="The last manager account cannot be deleted."
                )

        # Preserve issue and activity history.
        # Unassign the user's currently assigned issues.
        cursor.execute(
            "UPDATE issues SET assigned_to = NULL WHERE assigned_to = ?",
            (username,)
        )

        # Deactivate rather than delete. Issues, comments and activity refer to
        # users by username, so the row stays to keep that username reserved;
        # otherwise a new account with the same name would inherit these records.
        cursor.execute(
            "UPDATE users SET deleted_at = CURRENT_TIMESTAMP WHERE id = ?",
            (user_id,)
        )

        conn.commit()

        return {
            "message": f"User {username} deleted successfully."
        }

    except HTTPException:
        conn.rollback()
        raise

    except Exception:
        conn.rollback()
        raise HTTPException(
            status_code=500,
            detail="Unable to delete user."
        )

    finally:
        conn.close()


# ---------- the application owner (superadmin) ----------
import companies
import owner


@app.post("/access-requests")
def request_access(data: AccessRequestIn):
    """Public: 'Request access' on the login page. Only logged for the owner; nothing is sent."""
    d = data.model_dump()
    d = {k: (v.strip() if isinstance(v, str) else v) for k, v in d.items()}
    d["email"] = d["email"].lower()
    conn = get_db()
    try:
        if owner.too_many(conn, d["email"]):
            raise HTTPException(429, "We already have your request. Please wait for us to get back to you.")
        owner.add_request(conn, d)
        conn.commit()
    finally:
        conn.close()
    return {"message": "Thanks! Your request has been logged. We'll get back to you by email."}


@app.get("/owner/access-requests")
def owner_requests(user=Depends(require_role("superadmin"))):
    conn = get_db()
    try:
        return owner.requests(conn)
    finally:
        conn.close()


@app.get("/owner/managers")
def owner_managers(user=Depends(require_role("superadmin"))):
    conn = get_db()
    try:
        return owner.managers(conn)
    finally:
        conn.close()


def _new_manager(conn, owner_name, company_id, username, email, mobile, request_id):
    """Adds a manager to a company (the caller commits). Returns the one-time password."""
    if conn.execute("SELECT id FROM users WHERE username=?", (username,)).fetchone():
        raise HTTPException(400, "Username already taken")
    if email_taken(conn, email, "manager"):
        raise HTTPException(400, "An employee already uses this email")
    password = generate_password()
    conn.execute("INSERT INTO users (username, email, mobile, password, role, company_id) VALUES (?,?,?,?,'manager',?)",
                 (username, email, mobile, hash_password(password), company_id))
    if request_id is not None:
        owner.mark_done(conn, request_id, owner_name, username, company_id)
    return password


def _request_or_404(conn, request_id):
    if request_id is not None and not conn.execute("SELECT id FROM access_requests WHERE id=?", (request_id,)).fetchone():
        raise HTTPException(404, "Access request not found")


def _login_result(message, username, email, password):
    sent, problem = mailer.send_login_details(email, username, password, reason="created")
    return {"message": message, "username": username, "email": email, "password": password,
            "emailed": sent, "email_problem": problem}


@app.get("/owner/companies")
def owner_companies(user=Depends(require_role("superadmin"))):
    conn = get_db()
    try:
        return companies.listing(conn)
    finally:
        conn.close()


@app.post("/owner/companies")
def owner_add_company(data: CompanyCreate, user=Depends(require_role("superadmin"))):
    """A new company (with the standard departments) and its first manager."""
    email, mobile = data.email.strip().lower(), clean_mobile(data.mobile)
    conn = get_db()
    try:
        if companies.name_taken(conn, data.name):
            raise HTTPException(400, "A company with this name already exists")
        _request_or_404(conn, data.request_id)
        cid = companies.create(conn, data.name, user["username"])
        password = _new_manager(conn, user["username"], cid, data.username, email, mobile, data.request_id)
        conn.commit()
    finally:
        conn.close()
    return {**_login_result("company added", data.username, email, password), "company_id": cid}


@app.put("/owner/companies/{company_id}")
def owner_update_company(company_id: int, data: CompanyUpdate, user=Depends(require_role("superadmin"))):
    """Rename a company, or switch it off (nobody in it can sign in; its data is kept) and on again."""
    conn = get_db()
    try:
        if not companies.get(conn, company_id):
            raise HTTPException(404, "Company not found")
        if data.name is not None:
            if companies.name_taken(conn, data.name, except_id=company_id):
                raise HTTPException(400, "A company with this name already exists")
            conn.execute("UPDATE companies SET name=? WHERE id=?", (" ".join(data.name.split()), company_id))
        if data.active is not None:
            companies.set_active(conn, company_id, data.active)
        if "teams_tenant_id" in data.model_fields_set:
            tenant = (data.teams_tenant_id or "").strip().lower() or None
            if tenant and conn.execute("SELECT 1 FROM companies WHERE lower(teams_tenant_id)=? AND id<>? "
                                       "AND deleted_at IS NULL", (tenant, company_id)).fetchone():
                raise HTTPException(400, "Another company already uses this Microsoft tenant")
            conn.execute("UPDATE companies SET teams_tenant_id=? WHERE id=?", (tenant, company_id))
        conn.commit()
    finally:
        conn.close()
    return {"message": "saved"}


@app.delete("/owner/companies/{company_id}")
def owner_delete_company(company_id: int, user=Depends(require_role("superadmin"))):
    """Deletes a company: it disappears from the list and nobody in it can sign in.
    Its users, issues and history stay in the database (nothing is erased)."""
    conn = get_db()
    try:
        if not companies.get(conn, company_id):
            raise HTTPException(404, "Company not found")
        companies.delete(conn, company_id)
        conn.commit()
    finally:
        conn.close()
    return {"message": "company deleted"}


@app.post("/owner/companies/{company_id}/managers")
def owner_add_manager(company_id: int, data: ManagerCreate, user=Depends(require_role("superadmin"))):
    email, mobile = data.email.strip().lower(), clean_mobile(data.mobile)
    conn = get_db()
    try:
        if not companies.get(conn, company_id):
            raise HTTPException(404, "Company not found")
        _request_or_404(conn, data.request_id)
        password = _new_manager(conn, user["username"], company_id, data.username, email, mobile, data.request_id)
        conn.commit()
    finally:
        conn.close()
    return _login_result("manager added", data.username, email, password)


@app.delete("/owner/managers/{user_id}")
def owner_delete_manager(user_id: int, user=Depends(require_role("superadmin"))):
    """Removes a manager's account (they can't sign in; their history stays). A company that is
    switched on keeps at least one manager: add another first, or delete the company."""
    conn = get_db()
    try:
        m = conn.execute("SELECT id, username, company_id FROM users WHERE id=? AND role='manager' AND deleted_at IS NULL",
                         (user_id,)).fetchone()
        if not m:
            raise HTTPException(404, "Manager not found")
        others = conn.execute("SELECT COUNT(*) FROM users WHERE role='manager' AND deleted_at IS NULL AND company_id=? "
                              "AND id<>?", (m["company_id"], user_id)).fetchone()[0]
        if not others and companies.usable(conn, m["company_id"]):
            raise HTTPException(400, "This is the company's only manager. Add another manager first, "
                                     "or switch the company off or delete it.")
        conn.execute("UPDATE issues SET assigned_to=NULL WHERE assigned_to=?", (m["username"],))
        conn.execute("UPDATE users SET deleted_at=CURRENT_TIMESTAMP WHERE id=?", (user_id,))
        conn.commit()
    finally:
        conn.close()
    return {"message": f"{m['username']} removed"}
