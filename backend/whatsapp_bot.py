"""The ticket bot on WhatsApp (Meta's WhatsApp Cloud API): 1:1 chats, the same assistant as the web app.

Flow: Meta POSTs every incoming message to /api/whatsapp/webhook -> signature_ok() proves it came
from Meta (HMAC with the App Secret) -> handle() runs in the background: who is it (identify, by the
sender's phone number against users.mobile), then employees talk to the intake assistant and the
replies are sent back into that person's WhatsApp chat.

Step 1: employees only. Agents and managers get a "coming next" reply.

Settings (backend/.env):
  WHATSAPP_PHONE_NUMBER_ID   the bot's number ID (Meta: WhatsApp > API Setup)
  WHATSAPP_TOKEN             access token used to send replies
  WHATSAPP_APP_SECRET        App settings > Basic > App Secret: checks every incoming message
  WHATSAPP_VERIFY_TOKEN      any word; typed into Meta's Webhooks page once, to confirm the address
  WHATSAPP_DEFAULT_COUNTRY_CODE  for mobiles saved without one (default 91, India)
  WHATSAPP_API_VERSION       Graph API version (default v23.0)
Without the first three the webhook refuses everything (503).
"""
import datetime
import hashlib
import hmac
import json
import logging
import os
import re
import secrets
import threading
import urllib.error
import urllib.request

import intake
import teams_bot as shared   # the parts of the Teams bot that aren't about Teams
from database import get_db

logger = logging.getLogger(__name__)

TEXT_MAX = 4096          # WhatsApp text message
BODY_MAX = 1024          # body of a message with buttons or a list
BUTTON_TITLE_MAX = 20
ROW_TITLE_MAX = 24
ROW_DESC_MAX = 72
LIST_ROWS = 10


def _env(name, default=""):
    return os.getenv(name, default).strip()


def configured():
    return bool(_env("WHATSAPP_APP_SECRET") and _env("WHATSAPP_TOKEN") and _env("WHATSAPP_PHONE_NUMBER_ID"))


# ------------------------------------------------------------------ is it really Meta?
def verify_subscription(mode, token, challenge):
    """Meta's one-time check of the webhook address. -> the challenge to echo back, or None."""
    expected = _env("WHATSAPP_VERIFY_TOKEN")
    if mode == "subscribe" and expected and token and challenge \
            and hmac.compare_digest(str(token).encode(), expected.encode()):
        return str(challenge)
    return None


def signature_ok(raw, header):
    """Meta signs every POST: X-Hub-Signature-256 = "sha256=" + HMAC-SHA256(App Secret, raw body)."""
    secret = _env("WHATSAPP_APP_SECRET")
    if not secret or not header or not header.startswith("sha256="):
        return False
    good = hmac.new(secret.encode(), raw, hashlib.sha256).hexdigest()
    return hmac.compare_digest(good.encode(), header[len("sha256="):].strip().lower().encode())


def messages_of(payload):
    """The incoming messages in one webhook call, for our own number only. Delivery and read receipts
    ("statuses") are ignored."""
    out = []
    if not isinstance(payload, dict) or payload.get("object") != "whatsapp_business_account":
        return out
    ours = _env("WHATSAPP_PHONE_NUMBER_ID")
    for entry in payload.get("entry") or []:
        for change in (entry or {}).get("changes") or []:
            value = (change or {}).get("value") or {}
            if (change or {}).get("field") != "messages" or not isinstance(value, dict):
                continue
            if str((value.get("metadata") or {}).get("phone_number_id") or "") != ours:
                continue
            for m in value.get("messages") or []:
                if not isinstance(m, dict) or not m.get("id") or not m.get("from"):
                    continue
                kind = m.get("type") or ""
                text, button = "", None
                if kind == "text":
                    text = ((m.get("text") or {}).get("body") or "").strip()
                elif kind == "interactive":
                    i = m.get("interactive") or {}
                    button = ((i.get("button_reply") or i.get("list_reply") or {}).get("id")) or None
                elif kind == "button":
                    button = (m.get("button") or {}).get("payload") or None
                out.append({"id": str(m["id"]), "from": re.sub(r"\D", "", str(m["from"])), "type": kind,
                            "text": text, "button": button})
    return out


# ------------------------------------------------------------------ who is it (phone number -> user)
def default_cc():
    return re.sub(r"\D", "", _env("WHATSAPP_DEFAULT_COUNTRY_CODE", "91")) or "91"


def phone_key(raw):
    """A saved mobile as WhatsApp writes numbers (country code + number, digits only), or None when it
    can't be a phone number. "98765 43210" -> "919876543210" with the default country code 91."""
    s = (raw or "").strip()
    d = re.sub(r"\D", "", s)
    if s.startswith("+") or s.startswith("00"):
        d = d[2:] if s.startswith("00") else d
        return d if 8 <= len(d) <= 15 else None
    cc = default_cc()
    if len(d) == 11 and d.startswith("0"):
        d = d[1:]
    if len(d) == 10:
        return cc + d
    if len(d) == len(cc) + 10 and d.startswith(cc):
        return d
    return None


REPLIES = {
    "not_registered": ("Hi! This WhatsApp number isn't registered in the ticket system. Please ask your manager "
                       "to add this number to your profile, then message me again."),
    "shared": ("This number is saved on more than one account in the ticket system, so I can't tell who you "
               "are. Please ask your manager to fix the mobile numbers."),
    "company_off": "Your company's access to the ticket system is switched off. Please contact your manager.",
    "owner": "The owner account isn't available on WhatsApp. Please use the web app.",
}


def identify(conn, wa_id):
    """-> {"user": {...}} or {"user": None, "reason": key of REPLIES}. Only an exact, unique match
    counts: a number on two accounts is refused rather than guessed."""
    wa_id = re.sub(r"\D", "", wa_id or "")
    rows = conn.execute(
        "SELECT u.id, u.username, u.role, u.department, u.company_id, u.email, u.mobile, c.active AS company_active "
        "FROM users u LEFT JOIN companies c ON c.id = u.company_id AND c.deleted_at IS NULL "
        "WHERE u.deleted_at IS NULL AND u.mobile IS NOT NULL AND trim(u.mobile) <> ''").fetchall()
    found = [r for r in rows if wa_id and phone_key(r["mobile"]) == wa_id]
    if not found:
        return {"user": None, "reason": "not_registered"}
    if len(found) > 1:
        return {"user": None, "reason": "shared"}
    r = dict(found[0])
    if r["role"] == "superadmin":
        return {"user": None, "reason": "owner"}
    if not r.pop("company_active"):
        return {"user": None, "reason": "company_off"}
    return {"user": r}


def mobile_problems(conn, company_id):
    """{user id: "invalid" | "shared"} for the Admin page: numbers the bot can't use."""
    rows = conn.execute("SELECT id, company_id, mobile FROM users WHERE deleted_at IS NULL "
                        "AND mobile IS NOT NULL AND trim(mobile) <> ''").fetchall()
    keys = {r["id"]: phone_key(r["mobile"]) for r in rows}
    count = {}
    for r in rows:   # shared only counts within the company, so nothing about other companies shows
        if keys[r["id"]] and r["company_id"] == company_id:
            count[keys[r["id"]]] = count.get(keys[r["id"]], 0) + 1
    out = {}
    for r in rows:
        if r["company_id"] != company_id:
            continue
        k = keys[r["id"]]
        if k is None:
            out[r["id"]] = "invalid"
        elif count.get(k, 0) > 1:
            out[r["id"]] = "shared"
    return out


# ------------------------------------------------------------------ talking to WhatsApp
def _post(body):
    url = (f"{_env('WHATSAPP_API_BASE', 'https://graph.facebook.com').rstrip('/')}/"
           f"{_env('WHATSAPP_API_VERSION', 'v23.0')}/{_env('WHATSAPP_PHONE_NUMBER_ID')}/messages")
    req = urllib.request.Request(url, data=json.dumps(body).encode(), method="POST",
                                 headers={"Content-Type": "application/json",
                                          "Authorization": "Bearer " + _env("WHATSAPP_TOKEN")})
    try:
        with urllib.request.urlopen(req, timeout=15) as r:
            r.read()
        return True
    except urllib.error.HTTPError as e:   # Meta's own error text; never the token
        try:
            detail = (json.loads(e.read() or b"{}").get("error") or {}).get("message", "")
        except ValueError:
            detail = ""
        logger.warning("WhatsApp send failed: HTTP %s %s", e.code, detail[:200])
    except Exception as e:   # noqa: BLE001 - a failed reply must not crash the server
        logger.warning("WhatsApp send failed: %s", e)
    return False


def wa_text(md):
    """The assistant's markdown -> WhatsApp's own: **bold** -> *bold*, [label](url) -> label: url."""
    md = re.sub(r"\*\*(.+?)\*\*", r"*\1*", md or "", flags=re.S)
    return re.sub(r"\[([^\]]+)\]\((https?://[^)\s]+)\)", r"\1: \2", md)


def _cut(text, limit):
    text = text or ""
    return text if len(text) <= limit else text[:limit - 1].rstrip() + "…"


def send_text(to, text):
    text = wa_text(text).strip()
    while text:   # long answers go as several messages, split at a line break where possible
        part = text[:TEXT_MAX]
        if len(text) > TEXT_MAX and "\n" in part[TEXT_MAX // 2:]:
            part = part[:part.rindex("\n")]
        _post({"messaging_product": "whatsapp", "to": to, "type": "text",
               "text": {"body": part, "preview_url": False}})
        text = text[len(part):].strip()


def send_buttons(to, body, buttons):
    """Up to 3 reply buttons: [(id, title)]."""
    _post({"messaging_product": "whatsapp", "to": to, "type": "interactive", "interactive": {
        "type": "button", "body": {"text": _cut(wa_text(body), BODY_MAX)},
        "action": {"buttons": [{"type": "reply", "reply": {"id": i, "title": _cut(t, BUTTON_TITLE_MAX)}}
                               for i, t in buttons[:3]]}}})


def send_list(to, body, label, rows):
    """A list to pick one from: [(id, title, description)], at most 10."""
    _post({"messaging_product": "whatsapp", "to": to, "type": "interactive", "interactive": {
        "type": "list", "body": {"text": _cut(wa_text(body), BODY_MAX)},
        "action": {"button": _cut(label, BUTTON_TITLE_MAX), "sections": [{"title": _cut(label, 24), "rows": [
            {"id": i, "title": _cut(t, ROW_TITLE_MAX), **({"description": _cut(d, ROW_DESC_MAX)} if d else {})}
            for i, t, d in rows[:LIST_ROWS]]}]}}})


# ------------------------------------------------------------------ the person's WhatsApp session
def _session(conn, username):
    row = conn.execute("SELECT * FROM whatsapp_sessions WHERE username=?", (username,)).fetchone()
    s = dict(row) if row else {"username": username}
    s["buttons"] = json.loads(s.get("buttons") or "{}")
    s["edits"] = json.loads(s.get("edits") or "{}")
    return s


def _save_session(conn, s):
    conn.execute(
        """INSERT INTO whatsapp_sessions (username, wa_id, company_id, intake_thread, buttons, edits, awaiting,
                                          last_inbound_at, updated_at, last_notified_id)
           VALUES (?,?,?,?,?,?,?,?,CURRENT_TIMESTAMP,
                   (SELECT COALESCE(MAX(id), 0) FROM notifications WHERE username=?1))
           ON CONFLICT(username) DO UPDATE SET wa_id=excluded.wa_id, company_id=excluded.company_id,
               intake_thread=excluded.intake_thread, buttons=excluded.buttons, edits=excluded.edits,
               awaiting=excluded.awaiting, last_inbound_at=excluded.last_inbound_at, updated_at=CURRENT_TIMESTAMP""",
        (s["username"], s.get("wa_id"), s.get("company_id"), s.get("intake_thread"), json.dumps(s.get("buttons") or {}),
         json.dumps(s.get("edits") or {}), s.get("awaiting"), s.get("last_inbound_at")))
    conn.commit()


def _first_time(conn, message_id):
    """Meta may deliver the same message more than once: only the first one is answered."""
    cur = conn.execute("INSERT OR IGNORE INTO whatsapp_seen (message_id, seen_at) VALUES (?, CURRENT_TIMESTAMP)",
                       (message_id,))
    conn.execute("DELETE FROM whatsapp_seen WHERE seen_at < datetime('now', '-3 days')")
    conn.commit()
    return cur.rowcount == 1


class _Out:
    """Collects the buttons offered in this turn; each gets a fresh random ID, so a button from an
    earlier message no longer matches anything."""
    def __init__(self, s, to):
        self.s, self.to = s, to
        s["buttons"] = {}

    def button(self, value):
        token = secrets.token_urlsafe(6)
        self.s["buttons"][token] = value
        return "b:" + token


# ------------------------------------------------------------------ one incoming message
WELCOME = ("Hi {name}! I'm the ticket assistant. Tell me what's wrong to raise a ticket, or ask me about "
           "the tickets you've raised.")
STAFF_LATER = ("Hi {name}! The agent and manager assistant on WhatsApp is coming soon. For now, please use "
               "the web app or Teams.")
NOT_TEXT = "For now I can only read text messages. Please type your message."
GREETINGS = {"hi", "hello", "hey", "hii", "hai", "good morning", "good afternoon", "good evening"}

_locks = {}
_locks_guard = threading.Lock()


def handle(payload):
    """Runs after the 200 has gone back to Meta. One person's messages are handled one at a time, in order."""
    for m in messages_of(payload):
        with _locks_guard:
            lock = _locks.setdefault(m["from"], threading.Lock())
        with lock:
            _handle(m)


def _handle(m):
    wa = m["from"]
    conn = get_db()
    try:
        if not _first_time(conn, m["id"]):
            return
        got = identify(conn, wa)
        user = got["user"]
        if user is None:
            send_text(wa, REPLIES[got["reason"]])
            return
        s = _session(conn, user["username"])
        is_new = "wa_id" not in s
        s.update({"wa_id": wa, "company_id": user["company_id"],
                  "last_inbound_at": datetime.datetime.now(datetime.timezone.utc).isoformat(timespec="seconds")})
        if user["role"] in ("agent", "manager"):
            send_text(wa, STAFF_LATER.format(name=user["username"]))
        elif m["type"] not in ("text", "interactive", "button"):
            send_text(wa, NOT_TEXT)
        else:
            value = None
            if m["button"]:
                value = s["buttons"].get(m["button"][2:]) if m["button"].startswith("b:") else None
                if value is None:
                    send_text(wa, "That button is from an earlier step, so it no longer works. "
                                  "Just tell me what you need.")
                    _save_session(conn, s)
                    return
            if is_new and not value and m["text"].lower().strip(" .!") in GREETINGS:
                send_text(wa, WELCOME.format(name=user["username"]))
            else:
                _employee_turn(conn, user, s, wa, m["text"], value)
        _save_session(conn, s)
    except intake.AIRateLimited as e:
        send_text(wa, f"The AI has reached its usage limit for now. Please try again {e.wait_text()}.")
    except intake.AssistantUnavailable:
        send_text(wa, "The assistant is unavailable right now. Please try again in a moment, or use the web app.")
    except Exception:   # noqa: BLE001
        logger.exception("WhatsApp message failed")
        send_text(wa, "Sorry, something went wrong on my side. Please try again.")
    finally:
        conn.close()


# ------------------------------------------------------------------ employees: the intake assistant
def _draft_now(prompt, edits):
    """The draft as the person sees it: the assistant's, with their changes."""
    try:
        return shared._edited_draft(prompt["draft"], edits)
    except ValueError:
        return dict(prompt["draft"])


def _where_title(d):
    return " › ".join(x for x in (d.get("department"), d.get("category"), d.get("sub_category")) if x)


def _show_prompt(out, thread, prompt, new_msgs, company_id, edits):
    """The buttons for what the assistant is waiting for (WhatsApp's version of the Teams cards)."""
    t = prompt["type"]
    tag = {"tr": t, "thread": thread}
    to = out.to
    if t == "question":
        for m in new_msgs:
            if m.get("kind") == "confirm_action":
                p = m["data"]
                send_buttons(to, m["text"], [
                    (out.button({**tag, "do": p["action"], "issue_id": p["issue"]["id"], "info": p.get("info") or ""}),
                     "Yes"),
                    (out.button({**tag, "do": "keep", "issue_id": p["issue"]["id"]}), "No")])
    elif t == "choose":
        send_buttons(to, "Did that fix it?", [(out.button({**tag, "action": "solved"}), "That fixed it"),
                                              (out.button({**tag, "action": "continue"}), "Still not fixed")])
    elif t == "review":
        d = _draft_now(prompt, edits)
        lines = ["**Check your ticket before it's raised.**", "",
                 f"**Title:** {d.get('title') or ''}",
                 f"**Description:** {d.get('description') or '-'}",
                 f"**Team:** {_where_title(d)}",
                 f"**Priority:** {d.get('priority') or 'Medium'}"]
        if prompt.get("actions_taken"):
            lines.append(f"**Already tried:** {', '.join(prompt['actions_taken'])}")
        send_text(to, "\n".join(lines))
        send_buttons(to, "Is this right?", [(out.button({**tag, "action": "submit"}), "Raise ticket"),
                                            (out.button({**tag, "wa": "change"}), "Change"),
                                            (out.button({**tag, "action": "cancel"}), "Cancel")])
    elif t == "own_issue":
        i = prompt["issue"]
        buttons = [(out.button({**tag, "action": "open"}), f"Follow #{i['id']}")]
        if prompt.get("can_reopen"):
            buttons.append((out.button({**tag, "action": "reopen"}), f"Reopen #{i['id']}"))
        buttons.append((out.button({**tag, "action": "different"}), "Different problem"))
        send_buttons(to, "What would you like to do?", buttons)
    elif t == "alert":
        send_buttons(to, "Do you still need to raise a ticket?",
                     [(out.button({**tag, "action": "explained"}), "That explains it"),
                      (out.button({**tag, "action": "raise"}), "Raise ticket anyway")])


EDIT_FIELDS = [("title", "Title", "A short summary"), ("description", "Description", "What's happening"),
               ("where", "Team and category", "Who should handle it"), ("priority", "Priority", "How urgent it is")]
WHERE_PAGE = LIST_ROWS - 1   # the last row of a full page is "More"


def _review_change(conn, user, s, wa, thread, prompt, value):
    """The "Change" button and what follows it: pick a field, then type or pick its new value."""
    out = _Out(s, wa)
    tag = {"tr": "review", "thread": thread}
    step = value.get("wa")
    if step == "change":
        send_list(wa, "What would you like to change?", "Choose", [
            (out.button({**tag, "wa": "field", "field": f}), title, desc) for f, title, desc in EDIT_FIELDS])
        return
    if step == "field" and value.get("field") in ("title", "description"):
        s["awaiting"] = value["field"]
        send_text(wa, "Please send the new title." if value["field"] == "title"
                  else "Please send the new description.")
        return
    if step == "field" and value.get("field") == "priority":
        send_list(wa, "How urgent is it?", "Priority", [
            (out.button({**tag, "wa": "set", "field": "priority", "value": p}), p, "") for p in shared.PRIORITIES])
        return
    if step in ("field", "page") and value.get("field", "where") == "where":
        choices = shared._where_choices(user["company_id"], _draft_now(prompt, s["edits"]))
        page = int(value.get("page") or 0)
        start = page * WHERE_PAGE
        shown = choices[start:start + (WHERE_PAGE if len(choices) - start > LIST_ROWS else LIST_ROWS)]
        rows = [(out.button({**tag, "wa": "set", "field": "where", "value": c["value"]}),
                 c["title"].split(" › ")[-1], c["title"]) for c in shown]
        if start + len(shown) < len(choices):
            rows.append((out.button({**tag, "wa": "page", "field": "where", "page": page + 1}), "More…",
                         "Show more teams and categories"))
        send_list(wa, "Which team and category fits best?", "Team", rows)
        return
    if step == "set" and value.get("field") in ("priority", "where"):
        _set_edit(s, value["field"], value.get("value"), wa, thread, prompt, user)
        return
    send_text(wa, "Sorry, I couldn't use that answer. Please check it and try again.")


def _set_edit(s, field, new, wa, thread, prompt, user):
    """Checks one change exactly like the web form would, keeps it, and shows the ticket again."""
    edits = {**s["edits"], field: new}
    try:
        shared._edited_draft(prompt["draft"], edits)
    except ValueError as e:
        msg = str(e)
        send_text(wa, msg if msg.startswith(("Please", "The ")) else
                  "Sorry, I couldn't use that answer. Please check it and try again.")
        return
    s["edits"], s["awaiting"] = edits, None
    _show_prompt(_Out(s, wa), thread, prompt, [], user["company_id"], edits)


def _employee_turn(conn, user, s, wa, text, value):
    username = user["username"]
    thread = s.get("intake_thread")
    if thread and intake.owner(thread) != username:
        thread = None
    prompt = intake.view(thread)["prompt"] if thread else None
    if prompt and prompt["type"] == "done":
        thread, prompt = None, None
    if not prompt or prompt["type"] != "review":
        s["edits"], s["awaiting"] = {}, None

    if value:
        if not thread or value.get("thread") != thread or value.get("tr") != prompt["type"]:
            send_text(wa, "That button is from an earlier step, so it no longer works. Just tell me what you need.")
            return
        s["awaiting"] = None
        if value.get("wa"):
            _review_change(conn, user, s, wa, thread, prompt, value)
            return
        if prompt["type"] == "review" and value.get("action") == "submit":
            value = {**value, **s["edits"]}
        try:
            resume = shared._resume_from_button(user, prompt, value)
        except ValueError as e:
            from pydantic import ValidationError
            msg = str(e) if prompt["type"] == "review" and not isinstance(e, ValidationError) else ""
            send_text(wa, msg if msg.startswith(("Please", "The ")) else
                      "Sorry, I couldn't use that answer. Please check it and try again.")
            return
        before = len(intake.view(thread)["messages"])
        out = intake.reply(thread, resume)
    elif not text:
        return
    elif text.lower().strip(" .!") in shared.NEW_CHAT:
        s["intake_thread"], s["edits"], s["awaiting"], s["buttons"] = None, {}, None, {}
        send_text(wa, "Okay, let's start fresh. What do you need help with?")
        return
    elif thread and prompt["type"] == "review" and s.get("awaiting") in ("title", "description"):
        _set_edit(s, s["awaiting"], text[:5000], wa, thread, prompt, user)
        return
    elif thread and prompt["type"] == "question":
        before = len(intake.view(thread)["messages"])
        out = intake.reply(thread, text[:2000])
    elif thread:
        send_text(wa, "Please answer with the buttons above, or type *new* to start over.")
        return
    else:
        out = intake.start(username, text[:2000])
        thread, before = out["thread_id"], 1   # the employee's own first message isn't echoed back

    s["intake_thread"] = thread
    if out["prompt"]["type"] != "review":
        s["edits"] = {}
    new = [m for m in out["messages"][before:] if m.get("role") == "assistant"]
    for m in new:
        if m.get("kind") != "confirm_action":
            send_text(wa, shared._message_text(m))
    _show_prompt(_Out(s, wa), thread, out["prompt"], new, user["company_id"], s["edits"])
