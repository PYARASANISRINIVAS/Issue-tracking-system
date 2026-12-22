"""Who is writing to the Teams bot: a Teams message -> one user of this app, or nobody.

Every Teams message carries the sender's permanent Microsoft ID (from.aadObjectId) and their
organisation (the tenant ID). Linking:
  1. The organisation must be a company here (companies.teams_tenant_id), switched on.
  2. Known Teams ID in that company -> that user.
  3. Otherwise the sender's sign-in name (looked up from Teams by the caller) must match a user's
     teams_upn, set by the manager; the Teams ID is then saved, so later messages match by ID.
Anything else is refused: a message is never answered for someone it can't be tied to.
Only 1:1 (personal) chats are accepted, so replies are never seen by anyone else.
"""


def read_activity(activity):
    """The parts of a Teams message (Bot Framework "activity") that linking needs."""
    activity = activity if isinstance(activity, dict) else {}
    conv = activity.get("conversation") or {}
    sender = activity.get("from") or {}
    tenant = (((activity.get("channelData") or {}).get("tenant") or {}).get("id")
              or conv.get("tenantId") or "")
    return {
        "type": activity.get("type") or "",
        "text": (activity.get("text") or "").strip(),
        "tenant_id": str(tenant).strip().lower(),
        "aad_id": str(sender.get("aadObjectId") or "").strip().lower(),
        "teams_user_id": sender.get("id") or "",
        "name": sender.get("name") or "",
        "personal": (conv.get("conversationType") or "personal") == "personal",
        "conversation_id": conv.get("id") or "",
        "service_url": activity.get("serviceUrl") or "",
    }


NOT_LINKED = ("Hi! Your Teams account isn't linked to the ticket system yet. Please ask your manager to "
              "add your Teams sign-in to your profile, then message me again.")
REPLIES = {
    "not_personal": "I only work in a 1:1 chat. Please message me directly.",
    "unknown_tenant": "Your organisation isn't connected to the ticket system yet. Please ask your manager.",
    "company_off": "Your company's access to the ticket system is switched off. Please contact your manager.",
    "conflict": ("Your Teams sign-in is linked to a different Teams account in the ticket system. Please ask "
                 "your manager to save your Teams sign-in again."),
    "not_linked": NOT_LINKED,
    "bad_message": NOT_LINKED,
}


def identify(conn, tenant_id, aad_id, upn=None, personal=True):
    """-> {"user": {...}, "linked_now": bool} or {"user": None, "reason": key of REPLIES}.
    upn: the sender's sign-in name from Teams, needed only the first time (when the ID isn't known yet)."""
    tenant_id = (tenant_id or "").strip().lower()
    aad_id = (aad_id or "").strip().lower()
    if not personal:
        return {"user": None, "reason": "not_personal"}
    if not tenant_id or not aad_id:
        return {"user": None, "reason": "bad_message"}
    company = conn.execute("SELECT id, active FROM companies WHERE lower(teams_tenant_id)=? AND deleted_at IS NULL",
                           (tenant_id,)).fetchone()
    if not company:
        return {"user": None, "reason": "unknown_tenant"}
    if not company["active"]:
        return {"user": None, "reason": "company_off"}
    cid = company["id"]
    cols = "id, username, role, department, company_id, email, teams_upn, teams_aad_id"
    row = conn.execute(f"SELECT {cols} FROM users WHERE teams_aad_id=? AND company_id=? AND deleted_at IS NULL "
                       "AND role <> 'superadmin'", (aad_id, cid)).fetchone()
    if row:
        return {"user": dict(row), "linked_now": False}
    upn = (upn or "").strip().lower()
    if not upn:
        return {"user": None, "reason": "not_linked"}
    row = conn.execute(f"SELECT {cols} FROM users WHERE lower(teams_upn)=? AND company_id=? AND deleted_at IS NULL "
                       "AND role <> 'superadmin'", (upn, cid)).fetchone()
    if not row:
        return {"user": None, "reason": "not_linked"}
    if row["teams_aad_id"] and row["teams_aad_id"] != aad_id:
        return {"user": None, "reason": "conflict"}
    conn.execute("UPDATE users SET teams_aad_id=? WHERE id=?", (aad_id, row["id"]))
    conn.commit()
    user = dict(row)
    user["teams_aad_id"] = aad_id
    return {"user": user, "linked_now": True}
