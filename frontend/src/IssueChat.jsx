import { useCallback, useEffect, useRef, useState } from "react";
import { getComments, addComment, getUser } from "./api";
import Icon from "./Icons";
import MicButton from "./MicButton";
import { utcToLocal } from "./time";
import "./IssueChat.css";

const POLL_MS = 8000;

/* Chat between the employee who raised an issue and the department handling it.
   Opens as a panel on the right; each message notifies the other side (bell). */
export default function IssueChat({ issueId, title, subtitle, closed, onClose }) {
  const me = getUser()?.username;
  const [items, setItems] = useState([]);
  const [text, setText] = useState("");
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const endRef = useRef(null);
  const inputRef = useRef(null);

  const load = useCallback(async () => {
    try {
      setItems(await getComments(issueId));
      setError("");
    } catch (err) {
      setError(err.message || "Could not load the messages.");
    } finally {
      setLoading(false);
    }
  }, [issueId]);

  // While this panel is open, the floating Assistant button moves out of its way (IssueChat.css).
  useEffect(() => {
    document.body.classList.add("ic-open");
    return () => document.body.classList.remove("ic-open");
  }, []);

  useEffect(() => {
    let live = true;
    const tick = () => { if (live && !document.hidden) load(); };
    const first = setTimeout(tick, 0);
    const timer = setInterval(tick, POLL_MS);
    return () => { live = false; clearTimeout(first); clearInterval(timer); };
  }, [load]);

  useEffect(() => { endRef.current?.scrollIntoView({ block: "end" }); }, [items.length]);
  useEffect(() => { inputRef.current?.focus(); }, []);
  useEffect(() => {
    const onKey = (e) => { if (e.key === "Escape") onClose(); };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  async function send(e) {
    e?.preventDefault();
    const body = text.trim();
    if (!body || sending) return;
    setSending(true);
    setError("");
    try {
      await addComment(issueId, body);
      setText("");
      await load();
    } catch (err) {
      setError(err.message || "Could not send the message.");
    } finally {
      setSending(false);
    }
  }

  return (
    <aside className="ic-panel" role="dialog" aria-label={title}>
      <header className="ic-head">
        <span className="ic-icon"><Icon name="chat" size={16} /></span>
        <div className="ic-head-text">
          <strong>{title}</strong>
          {subtitle && <small>{subtitle}</small>}
        </div>
        <button type="button" className="ic-close" onClick={onClose} aria-label="Close chat"><Icon name="x" size={16} /></button>
      </header>

      <div className="ic-body">
        {loading ? (
          <p className="ic-empty">Loading…</p>
        ) : items.length === 0 ? (
          <p className="ic-empty">No messages yet. Write the first one; the other side gets a notification.</p>
        ) : (
          items.map((m) => {
            const mine = m.author === me;
            return (
              <div key={m.id} className={`ic-msg ${mine ? "mine" : "theirs"}`}>
                {!mine && (
                  <span className="ic-author">
                    {m.author}{m.author_role && m.author_role !== "employee" ? ` · ${m.author_role}` : ""}
                  </span>
                )}
                <p>{m.body}</p>
                <time>{utcToLocal(m.created_at)}</time>
              </div>
            );
          })
        )}
        <div ref={endRef} />
      </div>

      {error && <div className="ic-error" role="alert"><Icon name="alert" size={14} /> {error}</div>}

      {closed ? (
        <p className="ic-closed">This issue is closed, so the chat is read only.</p>
      ) : (
        <form className="ic-composer" onSubmit={send}>
          <textarea
            ref={inputRef}
            rows={2}
            value={text}
            maxLength={5000}
            placeholder="Type a message…"
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) send(e); }}
            disabled={sending}
          />
          <MicButton value={text} onChange={setText} disabled={sending} maxLength={5000} />
          <button type="submit" disabled={sending || !text.trim()} aria-label="Send message">
            <Icon name="send" size={16} />
          </button>
        </form>
      )}
    </aside>
  );
}
