"""Saved chats of the department assistant: each agent has their own list of chats
(like sessions), can switch between them and delete them. Only the owner sees a chat.

A chat is stored as the page's own JSON (messages, the issues it is about, an unfinished
resolve), so it reopens exactly as it was left."""
import json

NOW = "strftime('%Y-%m-%d %H:%M:%f','now')"   # to the millisecond, so the order is exact

MAX_CHATS = 50            # per agent; the oldest are removed beyond this
MAX_BYTES = 300_000       # one chat's JSON


def init(conn):
    conn.execute("""CREATE TABLE IF NOT EXISTS agent_bot_chats (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        username TEXT NOT NULL,
        title TEXT NOT NULL DEFAULT 'New chat',
        data TEXT NOT NULL DEFAULT '{}',
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP)""")
    conn.execute("CREATE INDEX IF NOT EXISTS idx_agent_bot_chats_user ON agent_bot_chats(username, updated_at)")


def _dump(data):
    text = json.dumps(data, ensure_ascii=False)
    if len(text.encode()) > MAX_BYTES:
        raise ValueError("This chat is too long to save. Start a new chat.")
    return text


def _title(title):
    t = " ".join((title or "").split())[:60]
    return t or "New chat"


def listing(conn, username):
    return [dict(r) for r in conn.execute(
        "SELECT id, title, created_at, updated_at FROM agent_bot_chats WHERE username=? "
        "ORDER BY updated_at DESC, id DESC", (username,))]


def create(conn, username, title, data):
    cur = conn.execute(f"INSERT INTO agent_bot_chats (username, title, data, created_at, updated_at) "
                       f"VALUES (?,?,?,{NOW},{NOW})",
                       (username, _title(title), _dump(data)))
    old = conn.execute("SELECT id FROM agent_bot_chats WHERE username=? ORDER BY updated_at DESC, id DESC "
                       "LIMIT -1 OFFSET ?", (username, MAX_CHATS)).fetchall()
    for r in old:
        conn.execute("DELETE FROM agent_bot_chats WHERE id=?", (r["id"],))
    return cur.lastrowid


def get(conn, username, chat_id):
    r = conn.execute("SELECT id, title, data, created_at, updated_at FROM agent_bot_chats WHERE id=? AND username=?",
                     (chat_id, username)).fetchone()
    if not r:
        return None
    out = dict(r)
    try:
        out["data"] = json.loads(out["data"])
    except ValueError:
        out["data"] = {}
    return out


def save(conn, username, chat_id, title, data):
    return conn.execute(f"UPDATE agent_bot_chats SET title=?, data=?, updated_at={NOW} "
                        "WHERE id=? AND username=?", (_title(title), _dump(data), chat_id, username)).rowcount


def delete(conn, username, chat_id):
    return conn.execute("DELETE FROM agent_bot_chats WHERE id=? AND username=?", (chat_id, username)).rowcount
