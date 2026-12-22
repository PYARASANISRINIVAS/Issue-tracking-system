"""The ticket bot in Microsoft Teams: 1:1 chats only, the same assistants as the web app.

Flow: Teams (or the local simulator) POSTs each message ("activity") to /api/teams/messages ->
accept() checks where it came from -> handle() runs in the background: who is it (teams_link), then
employees talk to the intake assistant and agents / managers to the department assistant, and the
replies are posted back into that person's own chat.

Modes
- Local test (TEAMS_APP_ID empty): only accepts messages from this computer, and only replies to a
  simulator on this computer. Nothing is checked with Microsoft; for the Agents Playground.
- Real Teams (TEAMS_APP_ID set): not built yet. Microsoft's sign-in checks on incoming messages and
  the token for replies come with the real connection; until then every message is refused.
"""
import datetime
import json
import logging
import os
import threading
import urllib.parse
import urllib.request

import intake
import teams_link
from database import get_db

logger = logging.getLogger(__name__)
LOOPBACK = {"127.0.0.1", "::1", "localhost"}
ADAPTIVE = "application/vnd.microsoft.card.adaptive"


def local_mode():
    return not os.getenv("TEAMS_APP_ID", "").strip()


def _host(url):
    try:
        return (urllib.parse.urlparse(url).hostname or "").lower()
    except ValueError:
        return ""


def accept(client_host, activity):
    """-> (status, reason). 200: handle it. Anything else: refuse it now, without reading it further."""
    if not isinstance(activity, dict):
        return 400, "Not a Teams message"
    if not local_mode():
        return 503, "The real Teams connection isn't set up on this server yet"
    if (client_host or "").lower() not in LOOPBACK:
        return 403, "Local test mode only accepts messages from this computer"
    if _host(activity.get("serviceUrl") or "") not in LOOPBACK:
        return 400, "Local test mode only replies to a simulator on this computer"
    return 200, ""


# ------------------------------------------------------------------ talking to Teams
def _call(method, url, body=None):
    data = json.dumps(body).encode() if body is not None else None
    req = urllib.request.Request(url, data=data, method=method, headers={"Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=15) as r:
        raw = r.read()
    return json.loads(raw) if raw else {}


def _conv_url(ref, tail=""):
    base = ref["service_url"].rstrip("/")
    if local_mode():
        # Windows tries IPv6 first for "localhost" and waits ~2 s per reply when the simulator is IPv4 only.
        base = base.replace("://localhost:", "://127.0.0.1:", 1)
    return (base + "/v3/conversations/"
            + urllib.parse.quote(ref["conversation_id"], safe="") + tail)


def send(ref, text=None, cards=(), kind="message"):
    """Posts into the person's chat. ref: where to (from the person's last message)."""
    body = {"type": kind, "from": ref["bot"], "recipient": ref["user"], "conversation": {"id": ref["conversation_id"]}}
    if text:
        body["text"] = text
        body["textFormat"] = "markdown"
    if cards:
        body["attachments"] = [{"contentType": ADAPTIVE, "content": c} for c in cards]
    try:
        _call("POST", _conv_url(ref, "/activities"), body)
    except Exception as e:   # noqa: BLE001 - a failed reply must not crash the server
        logger.warning("Teams reply failed: %s", e)


def sign_in_name(ref):
    """The sender's sign-in name (UPN), asked from Teams; only needed until they're linked."""
    try:
        m = _call("GET", _conv_url(ref, "/members/" + urllib.parse.quote(ref["user"].get("id") or "", safe="")))
    except Exception as e:   # noqa: BLE001
        logger.info("Teams member lookup failed: %s", e)
        return None
    return m.get("userPrincipalName") or m.get("email")


def card(blocks, buttons=(), inputs=()):
    """An Adaptive Card: text blocks, optional inputs, buttons (title, data)."""
    body = [b if isinstance(b, dict) else {"type": "TextBlock", "text": b, "wrap": True} for b in blocks]
    body += list(inputs)
    return {"type": "AdaptiveCard", "$schema": "http://adaptivecards.io/schemas/adaptive-card.json",
            "version": "1.4", "body": body,
            "actions": [{"type": "Action.Submit", "title": t, "data": d} for t, d in buttons]}


def _issue_link(issue_id):
    base = os.getenv("APP_URL", "").strip().rstrip("/")
    if base.endswith("/login"):
        base = base[:-len("/login")]
    return f"{base}/issues/{issue_id}" if base else ""


# ------------------------------------------------------------------ the person's Teams session
def _session(conn, username):
    row = conn.execute("SELECT * FROM teams_sessions WHERE username=?", (username,)).fetchone()
    return dict(row) if row else {"username": username}


def _save_session(conn, s):
    conn.execute(
        """INSERT INTO teams_sessions (username, company_id, conversation_id, service_url, bot_json, user_json,
                                       intake_thread, history, context_ids, updated_at, last_notified_id)
           VALUES (?,?,?,?,?,?,?,?,?,CURRENT_TIMESTAMP,
                   (SELECT COALESCE(MAX(id), 0) FROM notifications WHERE username=?1))
           ON CONFLICT(username) DO UPDATE SET company_id=excluded.company_id,
               conversation_id=excluded.conversation_id, service_url=excluded.service_url,
               bot_json=excluded.bot_json, user_json=excluded.user_json, intake_thread=excluded.intake_thread,
               history=excluded.history, context_ids=excluded.context_ids, updated_at=CURRENT_TIMESTAMP""",
        (s["username"], s.get("company_id"), s.get("conversation_id"), s.get("service_url"), s.get("bot_json"),
         s.get("user_json"), s.get("intake_thread"), s.get("history"), s.get("context_ids")))
    conn.commit()


def _ref_of(activity):
    return {"service_url": activity.get("serviceUrl") or "",
            "conversation_id": (activity.get("conversation") or {}).get("id") or "",
            "bot": activity.get("recipient") or {}, "user": activity.get("from") or {}}


def _tz_minutes(activity):
    """The person's time zone (minutes east of UTC), from the local time Teams sends."""
    try:
        off = datetime.datetime.fromisoformat(activity.get("localTimestamp") or "").utcoffset()
        return int(off.total_seconds() // 60) if off is not None else 0
    except (TypeError, ValueError):
        return 0


# ------------------------------------------------------------------ one incoming message
WELCOME = ("Hi {name}! I'm the ticket assistant. Tell me what's wrong to raise a ticket, or ask me about "
           "the tickets you've raised.")
WELCOME_STAFF = ("Hi {name}! I'm your department assistant. Ask me about your tickets: what's urgent, what's "
                 "overdue, details of one, or questions about your department's records.")


_locks = {}
_locks_guard = threading.Lock()


def handle(activity):
    """Runs after the 200 has gone back to Teams, so slow AI answers don't time out. One person's
    messages are handled one at a time, in order, so two quick messages don't start two chats."""
    who = ((activity.get("from") or {}).get("aadObjectId") or (activity.get("from") or {}).get("id") or "") \
        if isinstance(activity, dict) else ""
    with _locks_guard:
        lock = _locks.setdefault(who, threading.Lock())
    with lock:
        _handle(activity)


def _handle(activity):
    ref = _ref_of(activity)
    a = teams_link.read_activity(activity)
    if a["type"] not in ("message", "conversationUpdate"):
        return
    if a["type"] == "conversationUpdate":
        added = [m.get("id") for m in activity.get("membersAdded") or []]
        if not added or added == [ref["bot"].get("id")]:
            return    # only the bot was added: nothing to say yet
    conn = get_db()
    try:
        got = teams_link.identify(conn, a["tenant_id"], a["aad_id"], None, a["personal"])
        if got["user"] is None and got["reason"] == "not_linked":
            got = teams_link.identify(conn, a["tenant_id"], a["aad_id"], sign_in_name(ref), a["personal"])
        user = got["user"]
        if user is None:
            send(ref, teams_link.REPLIES[got["reason"]])
            return
        s = _session(conn, user["username"])
        s.update({"company_id": user["company_id"], "conversation_id": ref["conversation_id"],
                  "service_url": ref["service_url"], "bot_json": json.dumps(ref["bot"]),
                  "user_json": json.dumps(ref["user"])})
        staff = user["role"] in ("agent", "manager")
        value = activity.get("value") if isinstance(activity.get("value"), dict) else None
        if a["type"] == "conversationUpdate" or (got.get("linked_now") and not a["text"] and not value):
            _save_session(conn, s)
            send(ref, (WELCOME_STAFF if staff else WELCOME).format(name=user["username"]))
            return
        send(ref, kind="typing")
        if staff:
            _staff_turn(conn, user, s, ref, a["text"], value, _tz_minutes(activity))
        else:
            _employee_turn(conn, user, s, ref, a["text"], value)
        _save_session(conn, s)
    except (intake.AIRateLimited,) as e:
        send(ref, f"The AI has reached its usage limit for now. Please try again {e.wait_text()}.")
    except intake.AssistantUnavailable:
        send(ref, "The assistant is unavailable right now. Please try again in a moment, or use the web app.")
    except Exception:   # noqa: BLE001
        logger.exception("Teams message failed")
        send(ref, "Sorry, something went wrong on my side. Please try again.")
    finally:
        conn.close()


# ------------------------------------------------------------------ employees: the intake assistant
NEW_CHAT = {"new", "restart", "start over", "new chat", "reset"}


def _steps_text(steps):
    return "\n".join(f"{i}. {s}" for i, s in enumerate(steps or [], 1))


def _message_text(m):
    text = m.get("text") or ""
    data = m.get("data") or {}
    if m.get("kind") in ("fix", "self_help") and data.get("steps"):
        text += "\n\n" + _steps_text(data["steps"])
    if m.get("kind") == "raised" and data.get("issue_id") and _issue_link(data["issue_id"]):
        text += f"\n\n[View ticket #{data['issue_id']}]({_issue_link(data['issue_id'])})"
    return text


PRIORITIES = ("Low", "Medium", "High", "Urgent")
WHERE_MAX = 100   # choices in the Team and category list


def _where_value(d):
    return json.dumps([d.get("department"), d.get("category"), d.get("sub_category")])


def _where_choices(company_id, d):
    """Every department › category › sub-category the company has on, for the draft's list."""
    import taxonomy
    out = []
    try:
        tax = taxonomy.current(company_id) if company_id else {}
    except Exception:   # noqa: BLE001
        tax = {}
    for dept, cats in sorted(tax.items()):
        for cat, subs in sorted((cats or {}).items()):
            for sub in (sorted(subs) if subs else [None]):
                out.append({"title": " › ".join(x for x in (dept, cat, sub) if x),
                            "value": json.dumps([dept, cat, sub])})
    current = _where_value(d)
    if not any(c["value"] == current for c in out):   # the assistant's pick is always offered
        out.insert(0, {"title": " › ".join(x for x in (d.get("department"), d.get("category"),
                                                          d.get("sub_category")) if x), "value": current})
    else:   # keep the current one in the list even when there are many
        out.sort(key=lambda c: c["value"] != current)
    return out[:WHERE_MAX]


def _edited_draft(d, value):
    """The server's draft with the fields the person changed on the card."""
    out = dict(d)
    if isinstance(value.get("title"), str):
        out["title"] = value["title"].strip()
    if not (out.get("title") or "").strip():
        raise ValueError("Please give the ticket a title, then press **Raise ticket** again.")
    if len(out["title"]) > 200:
        raise ValueError("The title is too long (200 characters at most).")
    if isinstance(value.get("description"), str):
        out["description"] = value["description"].strip() or None
    if len(out.get("description") or "") > 5000:
        raise ValueError("The description is too long (5000 characters at most).")
    if value.get("priority") in PRIORITIES:
        out["priority"] = value["priority"]
    elif value.get("priority") not in (None, ""):
        raise ValueError("Please pick a priority from the list.")
    if isinstance(value.get("where"), str) and value["where"]:
        try:
            dept, cat, sub = json.loads(value["where"])
        except (ValueError, TypeError):
            raise ValueError("Please pick a team and category from the list.")
        out.update(department=dept, category=cat, sub_category=sub)
    return out


def _prompt_card(thread, prompt, new_msgs, company_id=None):
    """The buttons for what the assistant is waiting for now (None: just type)."""
    t = prompt["type"]
    tag = {"tr": t, "thread": thread}
    if t == "question":
        cards = []
        for m in new_msgs:
            if m.get("kind") == "confirm_action":
                p = m["data"]
                cards.append(card([f"**{m['text']}**"], [
                    ("Yes", {**tag, "do": p["action"], "issue_id": p["issue"]["id"], "info": p.get("info") or ""}),
                    ("No", {**tag, "do": "keep", "issue_id": p["issue"]["id"]})]))
        return cards
    if t == "choose":
        steps = prompt.get("steps") or []
        inputs = [{"type": "Input.ChoiceSet", "id": "tried", "isMultiSelect": True, "style": "expanded",
                   "label": "Which steps did you try?", "choices": [{"title": s, "value": s} for s in steps]}] \
            if steps else []
        return [card(["Did that fix it?"], [("That fixed it", {**tag, "action": "solved"}),
                                             ("Still not fixed: raise a ticket", {**tag, "action": "continue"})],
                     inputs)]
    if t == "review":
        d = prompt["draft"]
        blocks = ["**Check your ticket before it's raised.** You can change anything below."]
        if prompt.get("actions_taken"):
            blocks.append(f"Already tried: {', '.join(prompt['actions_taken'])}")
        inputs = [
            {"type": "Input.Text", "id": "title", "label": "Title", "value": d.get("title") or "",
             "maxLength": 200, "isRequired": True, "errorMessage": "Please give the ticket a title."},
            {"type": "Input.Text", "id": "description", "label": "Description", "isMultiline": True,
             "value": d.get("description") or "", "maxLength": 5000},
            {"type": "Input.ChoiceSet", "id": "where", "label": "Team and category", "style": "compact",
             "value": _where_value(d), "choices": _where_choices(company_id, d)},
            {"type": "Input.ChoiceSet", "id": "priority", "label": "Priority", "style": "expanded",
             "value": d.get("priority") or "Medium",
             "choices": [{"title": x, "value": x} for x in PRIORITIES]},
        ]
        return [card(blocks, [("Raise ticket", {**tag, "action": "submit"}), ("Cancel", {**tag, "action": "cancel"})],
                     inputs)]
    if t == "own_issue":
        i = prompt["issue"]
        buttons = [(f"Follow #{i['id']}", {**tag, "action": "open"})]
        if prompt.get("can_reopen"):
            buttons.append((f"Reopen #{i['id']}", {**tag, "action": "reopen"}))
        buttons.append(("It's a different problem", {**tag, "action": "different"}))
        return [card(["What would you like to do?"], buttons)]
    if t == "alert":
        return [card(["Do you still need to raise a ticket?"],
                     [("That explains it", {**tag, "action": "explained"}),
                      ("Raise a ticket anyway", {**tag, "action": "raise"})])]
    return []


def _resume_from_button(user, prompt, value):
    """The button's data -> what the assistant is waiting for (checked like the web endpoint)."""
    from schemas import IntakeAlert, IntakeChoice, IntakeOwnIssue, IntakeReview
    import taxonomy
    t = prompt["type"]
    if t == "question":
        if value.get("do") not in ("confirm", "reopen", "withdraw", "add_info", "keep"):
            raise ValueError("Unknown action")
        return {"do": value["do"], "issue_id": value.get("issue_id"), "info": str(value.get("info") or "")[:1000]}
    if t == "choose":
        tried = value.get("tried") or ""
        tried = [x for x in (tried.split(",") if isinstance(tried, str) else tried) if x]
        allowed = set(prompt.get("steps") or [])
        return IntakeChoice(action=value.get("action"), tried=[x for x in tried if x in allowed][:10]).model_dump()
    if t == "own_issue":
        return IntakeOwnIssue(action=value.get("action")).model_dump()
    if t == "alert":
        return IntakeAlert(action=value.get("action")).model_dump()
    if t == "review":
        d = prompt["draft"]
        if value.get("action") == "submit":
            # The person's edits from the card, checked exactly like the web form's. The attachments
            # always come from the server's own draft, never from the card.
            d = _edited_draft(d, value)
        review = IntakeReview(action=value.get("action"), draft=d if value.get("action") == "submit" else None)
        if review.draft and not taxonomy.is_valid(user["company_id"], review.draft.department,
                                                  review.draft.category, review.draft.sub_category):
            raise ValueError("Please pick a team and category from the list.")
        return review.model_dump()
    raise ValueError("Nothing to answer")


def _employee_turn(conn, user, s, ref, text, value):
    username = user["username"]
    thread = s.get("intake_thread")
    if thread and intake.owner(thread) != username:
        thread = None
    prompt = intake.view(thread)["prompt"] if thread else None
    if prompt and prompt["type"] == "done":
        thread, prompt = None, None

    if value:
        if not thread or value.get("thread") != thread or value.get("tr") != prompt["type"]:
            send(ref, "That button is from an earlier step, so it no longer works. Just tell me what you need.")
            return
        try:
            resume = _resume_from_button(user, prompt, value)
        except ValueError as e:
            from pydantic import ValidationError
            msg = str(e) if prompt["type"] == "review" and not isinstance(e, ValidationError) else ""
            send(ref, msg if msg.startswith(("Please", "The ")) else
                 "Sorry, I couldn't use that answer. Please check it and try again.")
            return
        before = len(intake.view(thread)["messages"])
        out = intake.reply(thread, resume)
    elif not text:
        return
    elif text.lower().strip(" .!") in NEW_CHAT:
        s["intake_thread"] = None
        send(ref, "Okay, let's start fresh. What do you need help with?")
        return
    elif thread and prompt["type"] == "question":
        before = len(intake.view(thread)["messages"])
        out = intake.reply(thread, text[:2000])
    elif thread:
        send(ref, "Please answer with the buttons above, or type **new** to start over.")
        return
    else:
        out = intake.start(username, text[:2000])
        thread, before = out["thread_id"], 1   # the employee's own first message isn't echoed back

    s["intake_thread"] = thread
    new = [m for m in out["messages"][before:] if m.get("role") == "assistant"]
    for m in new:
        if m.get("kind") != "confirm_action":
            send(ref, _message_text(m))
    cards = _prompt_card(thread, out["prompt"], new, user["company_id"])
    if cards:
        send(ref, cards=cards)


# ------------------------------------------------------------------ agents and managers
def _issue_line(i):
    late = {"overdue": " · **LATE**", "due_soon": " · due soon"}.get(i.get("sla"), "")
    link = _issue_link(i["id"])
    name = f"[#{i['id']}]({link})" if link else f"#{i['id']}"
    who = f" · {i['assigned_to']}" if i.get("assigned_to") else ""
    return f"- **{name}** {i['title']} · {i['status']} · {i['priority']}{late}{who}"


def _staff_turn(conn, user, s, ref, text, value, tz):
    import agent_bot
    from_button = False
    if value and value.get("tr") == "act":
        send(ref, _run_action(conn, user["username"], value))
        return
    if value and value.get("tr") == "say":
        text, from_button = str(value.get("text") or "")[:500], True
    if not text:
        return
    history = json.loads(s.get("history") or "[]")
    context = json.loads(s.get("context_ids") or "[]")
    res = agent_bot.handle(conn, dict(user), text, history, context, tz, from_button)
    parts = [res.get("reply") or ""]
    issues = res.get("issues") or ([res["issue"]] if res.get("issue") else [])
    if res.get("kind") in ("list", "walk", "action") and issues:
        parts.append("\n".join(_issue_line(i) for i in issues[:10]))
        if (res.get("count") or 0) > len(issues[:10]):
            parts.append(f"…and {res['count'] - len(issues[:10])} more. Ask me to narrow it down.")
    action_cards = _action_cards(res, user)
    if not action_cards and res.get("kind") in ("action", "walk", "alert", "add_user", "common"):
        parts.append("_This one is done in the web app for now: open the ticket there._")
    send(ref, "\n\n".join(p for p in parts if p), cards=action_cards)
    chips = []
    for c in res.get("chips") or []:
        label, say = (c, c) if isinstance(c, str) else ((c or {}).get("label"), (c or {}).get("text"))
        if label and say:
            chips.append((str(label)[:40], {"tr": "say", "text": str(say)[:500]}))
    if chips:
        send(ref, cards=[card(["Suggestions:"], chips[:4])])
    if res.get("issue"):
        context = [res["issue"]["id"]]
    elif issues:
        context = [i["id"] for i in issues][:25]
    history = (history + [{"role": "agent", "text": text[:1000]},
                          {"role": "assistant", "text": (res.get("reply") or "")[:1000]}])[-6:]
    s["history"], s["context_ids"] = json.dumps(history), json.dumps(context)


# ------------------------------------------------------------------ agents and managers: acting from Teams
# Every button runs the web app's own endpoint function (main.update_status / assign / add_comment) with
# the person read fresh from the database, so Teams can never do more than the website allows.
ACT_STATUS = {"acknowledge": "Acknowledged", "start": "Working", "resolve": "Resolved"}
ACT_DONE = {"acknowledge": "accepted", "start": "moved to Working", "resolve": "resolved",
            "assign": "assigned", "take": "assigned to you", "comment": "commented on"}
ACT_TITLE = {"acknowledge": "Accept", "start": "Start working", "resolve": "Resolve"}
NOTE_INPUT = {"type": "Input.Text", "id": "note", "isMultiline": True, "maxLength": 2000}


def _act_user(conn, username):
    """The person as the web app sees them right now (role, department, company), or None."""
    row = conn.execute("SELECT u.username, u.role, u.department, u.company_id FROM users u "
                       "JOIN companies c ON c.id = u.company_id AND c.active = 1 AND c.deleted_at IS NULL "
                       "WHERE u.username=? AND u.deleted_at IS NULL", (username,)).fetchone()
    return dict(row) if row else None


def _action_cards(res, user):
    """Buttons for what the assistant suggested: one confirm card, or a ticket card for one ticket."""
    issues = (res.get("issues") or [])[:10]
    action = res.get("action")
    if res.get("kind") == "details" and res.get("issue"):
        i = res["issue"]
        buttons = [("Accept", {"tr": "act", "do": "acknowledge", "ids": [i["id"]]}),
                   ("Start working", {"tr": "act", "do": "start", "ids": [i["id"]]}),
                   ("Resolve", {"tr": "act", "do": "resolve", "ids": [i["id"]]}),
                   ("Add comment", {"tr": "act", "do": "comment", "ids": [i["id"]]})]
        if user["role"] == "agent" and i.get("assigned_to") != user["username"]:
            buttons.insert(0, ("Take it", {"tr": "act", "do": "take", "ids": [i["id"]]}))
        return [card([f"**#{i['id']}** {i.get('title') or ''} · {i.get('status') or ''}",
                      "Write a note below to resolve (what fixed it) or to send as a comment."],
                     buttons[:5], [{**NOTE_INPUT, "placeholder": "Note or comment"}])]
    if res.get("kind") != "action" or not issues:
        return []
    ids = [i["id"] for i in issues]
    if action == "assign":
        pairs = [[i["id"], i["assign_to"]] for i in issues if i.get("assign_to")]
        if not pairs:
            return []
        return [card(["\n".join(f"- #{a} → {b}" for a, b in pairs)],
                     [("Assign", {"tr": "act", "do": "assign", "pairs": pairs}), ("Not now", {"tr": "act", "do": "no"})])]
    if action in ("resolve", "close"):
        return [card([f"Resolve {', '.join('#' + str(x) for x in ids)}? Write what fixed it:"],
                     [("Resolve", {"tr": "act", "do": "resolve", "ids": ids}), ("Not now", {"tr": "act", "do": "no"})],
                     [{**NOTE_INPUT, "placeholder": "What was wrong, and what fixed it"}])]
    if action in ACT_STATUS:
        return [card([f"{ACT_TITLE[action]}: {', '.join('#' + str(x) for x in ids)}?"],
                     [(f"Yes, {ACT_TITLE[action].lower()}", {"tr": "act", "do": action, "ids": ids}),
                      ("Not now", {"tr": "act", "do": "no"})])]
    return []


def _run_action(conn, username, value):
    """A pressed button: the changes made, one line each, through the web app's own checks."""
    import main
    from fastapi import HTTPException
    from pydantic import ValidationError
    from schemas import AssignUpdate, CommentCreate, StatusUpdate
    do = value.get("do")
    if do == "no":
        return "OK, nothing changed."
    user = _act_user(conn, username)
    if not user or user["role"] not in ("agent", "manager"):
        return "You can't make changes from here."
    raw_ids = value.get("ids") if do != "assign" else [p[0] for p in value.get("pairs") or [] if isinstance(p, list) and len(p) == 2]
    if do not in ("acknowledge", "start", "resolve", "comment", "take", "assign") or not isinstance(raw_ids, list):
        return "That button doesn't work any more. Ask me again."
    try:
        ids = [int(x) for x in raw_ids][:10]
    except (TypeError, ValueError):
        return "That button doesn't work any more. Ask me again."
    note = str(value.get("note") or "").strip()[:2000]
    if do == "resolve" and not note:
        return "Please write what fixed it in the box, then press **Resolve** again."
    if do == "comment" and not note:
        return "Please write your comment in the box, then press **Add comment** again."
    targets = dict((int(a), str(b)) for a, b in value["pairs"]) if do == "assign" else {}
    ok, failed = [], []
    for i in ids:
        try:
            if do in ACT_STATUS:
                main.update_status(i, StatusUpdate(status=ACT_STATUS[do], note=note or None), user)
            elif do == "comment":
                main.add_comment(i, CommentCreate(body=note), user)
            elif do == "take":
                main.assign(i, AssignUpdate(assigned_to=user["username"]), user)
            else:
                main.assign(i, AssignUpdate(assigned_to=targets[i]), user)
            ok.append(i)
        except HTTPException as e:
            failed.append(f"#{i}: {e.detail}")
        except (ValidationError, KeyError):
            failed.append(f"#{i}: not a valid change")
    lines = [f"✓ {', '.join('#' + str(x) for x in ok)} {ACT_DONE[do]}."] if ok else ["Nothing was changed."]
    return "\n\n".join(lines + [f"- {f}" for f in failed])


# ------------------------------------------------------------------ bell notifications copied to Teams
# notify.py (the bell and emails) is not changed: this loop only reads the notifications it has saved
# and posts each new one, once, into the person's Teams chat. A chat starts from the notifications
# that exist when it is first set up, so nobody gets their old ones all at once.
NOTIFY_EVERY = 5         # seconds between checks
NOTIFY_MAX = 10          # per person per check; the rest are summed up in one line
_notify_started = False
_notify_lock = threading.Lock()


def _notification_text(rows):
    lines = []
    for r in rows:
        line = "🔔 " + r["message"]
        if r["note"]:
            line += "\n\n> " + r["note"].replace("\n", " ")[:300]
        if r["issue_id"]:
            link = _issue_link(r["issue_id"])
            if link:
                line += f"\n\n[Open ticket #{r['issue_id']}]({link})"
        lines.append(line)
    return "\n\n---\n\n".join(lines)


def send_notifications():
    """One pass: every linked person with a Teams chat gets their new bell notifications."""
    if not local_mode():
        return   # the real Teams connection (signed outgoing messages) isn't built yet
    conn = get_db()
    try:
        sessions = conn.execute(
            "SELECT s.* FROM teams_sessions s JOIN users u ON u.username = s.username "
            "WHERE u.deleted_at IS NULL AND u.teams_aad_id IS NOT NULL "
            "AND s.conversation_id IS NOT NULL AND s.service_url IS NOT NULL").fetchall()
        for s in sessions:
            last = s["last_notified_id"]
            if last is None:   # a chat from before this feature: start from now
                conn.execute("UPDATE teams_sessions SET last_notified_id="
                             "(SELECT COALESCE(MAX(id), 0) FROM notifications WHERE username=?) WHERE username=?",
                             (s["username"], s["username"]))
                conn.commit()
                continue
            rows = conn.execute("SELECT * FROM notifications WHERE username=? AND id>? ORDER BY id",
                                (s["username"], last)).fetchall()
            if not rows:
                continue
            # Marked first, so a chat that can't be reached is never sent the same ones again.
            conn.execute("UPDATE teams_sessions SET last_notified_id=? WHERE username=?",
                         (rows[-1]["id"], s["username"]))
            conn.commit()
            if _host(s["service_url"]) not in LOOPBACK:
                continue
            unique, seen = [], set()
            for r in rows:   # the same update saved twice is shown once
                key = (r["issue_id"], r["alert_id"], r["action"], r["message"])
                if key not in seen:
                    seen.add(key)
                    unique.append(r)
            text = _notification_text(unique[:NOTIFY_MAX])
            if len(unique) > NOTIFY_MAX:
                text += f"\n\n…and {len(unique) - NOTIFY_MAX} more updates. See the bell in the web app."
            ref = {"service_url": s["service_url"], "conversation_id": s["conversation_id"],
                   "bot": json.loads(s["bot_json"] or "{}"), "user": json.loads(s["user_json"] or "{}")}
            send(ref, text)
    finally:
        conn.close()


def _notify_loop():
    import time
    while True:
        time.sleep(NOTIFY_EVERY)
        try:
            send_notifications()
        except Exception as e:   # noqa: BLE001 - keep the loop alive whatever happens
            logger.warning("Teams notifications failed: %s", type(e).__name__)


def start_notifier():
    global _notify_started
    with _notify_lock:
        if not _notify_started:
            _notify_started = True
            threading.Thread(target=_notify_loop, name="teams-notify", daemon=True).start()
