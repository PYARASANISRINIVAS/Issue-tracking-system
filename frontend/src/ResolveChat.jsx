import { useEffect, useRef, useState } from "react";
import RichText from "./RichText";
import { resolutionChat } from "./api";
import Icon from "./Icons";
import MicButton from "./MicButton";
import "./ResolveChat.css";

/* The agent explains how they fixed the issue: the assistant asks a few
   questions, writes a summary and a resolution note, and the agent reviews
   or edits the note before resolving. If the assistant is unavailable the
   agent writes the note by hand. */
export default function ResolveChat({ issueId, busy, onResolve, onCancel }) {
  const [messages, setMessages] = useState([]);   // {role: "assistant"|"agent", text}
  const [input, setInput] = useState("");
  const [thinking, setThinking] = useState(true);
  const [summary, setSummary] = useState(null);
  const [note, setNote] = useState("");
  const [editing, setEditing] = useState(false);
  const [manual, setManual] = useState(false);     // assistant unavailable
  const [error, setError] = useState("");
  const endRef = useRef(null);

  function handleReply(history, res) {
    if (res.summary) {
      setSummary(res.summary);
      setNote(res.summary.resolution_note || "");
    } else {
      setMessages([...history, { role: "assistant", text: res.question }]);
    }
  }

  function handleError(err) {
    if (err?.status === 503) {
      setManual(true);
    } else {
      setError(err?.message || "Something went wrong. Please try again.");
    }
  }

  function ask(history, finish = false) {
    setThinking(true);
    setError("");
    resolutionChat(issueId, history, finish)
      .then((res) => handleReply(history, res))
      .catch(handleError)
      .finally(() => setThinking(false));
  }

  // The first question.
  useEffect(() => {
    let live = true;
    resolutionChat(issueId, [])
      .then((res) => { if (live) handleReply([], res); })
      .catch((err) => { if (live) handleError(err); })
      .finally(() => { if (live) setThinking(false); });
    return () => { live = false; };
  }, [issueId]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [messages, thinking, summary]);

  function send(event) {
    event.preventDefault();
    const text = input.trim();
    if (!text || thinking) return;
    const history = [...messages, { role: "agent", text }];
    setMessages(history);
    setInput("");
    ask(history);
  }

  function startOver() {
    setSummary(null);
    setNote("");
    setEditing(false);
    setMessages([]);
    ask([]);
  }

  const answered = messages.some((m) => m.role === "agent");

  // ---------- Manual fallback ----------
  if (manual) {
    return (
      <div className="rc">
        <div className="rc-banner">
          <Icon name="alert" size={15} />
          The assistant is unavailable right now. Write the resolution note yourself.
        </div>
        <span className="mic-field">
          <textarea
            className="rc-note"
            rows={5}
            maxLength={2000}
            placeholder="What was the cause, what did you do, and what should the employee know?"
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
          <MicButton className="in-field" value={note} onChange={setNote} maxLength={2000} disabled={busy} />
        </span>
        <div className="rc-actions">
          <button type="button" className="rc-ghost" onClick={onCancel} disabled={busy}>Cancel</button>
          <button type="button" className="rc-primary" disabled={busy || !note.trim()}
                  onClick={() => onResolve(note.trim())}>
            <Icon name="checkCircle" size={15} /> Resolve issue
          </button>
        </div>
      </div>
    );
  }

  // ---------- Summary review ----------
  if (summary) {
    return (
      <div className="rc">
        <div className="rc-summary">
          <div className="rc-summary-head">
            <Icon name="sparkles" size={16} />
            <strong>Resolution summary</strong>
            <span>Check it before you resolve</span>
          </div>

          <div className="rc-summary-grid">
            <div className="rc-field">
              <span><Icon name="bulb" size={13} /> Root cause</span>
              <p>{summary.root_cause}</p>
            </div>
            <div className="rc-field">
              <span><Icon name="wrench" size={13} /> Fix</span>
              <p>{summary.fix}</p>
            </div>
          </div>

          {summary.steps?.length > 0 && (
            <div className="rc-field">
              <span><Icon name="clipboard" size={13} /> Steps taken</span>
              <ol>{summary.steps.map((s, i) => <li key={i}>{s}</li>)}</ol>
            </div>
          )}

          {summary.prevention && (
            <div className="rc-field">
              <span><Icon name="info" size={13} /> To avoid it next time</span>
              <p>{summary.prevention}</p>
            </div>
          )}

          <div className="rc-field rc-note-field">
            <span>
              <Icon name="text" size={13} /> Resolution note
              <em>The employee sees this</em>
              {!editing && (
                <button type="button" className="rc-link" onClick={() => setEditing(true)}>Edit</button>
              )}
            </span>
            {editing ? (
              <span className="mic-field">
                <textarea className="rc-note" rows={5} maxLength={2000}
                          value={note} onChange={(e) => setNote(e.target.value)} />
                <MicButton className="in-field" value={note} onChange={setNote} maxLength={2000} disabled={busy} />
              </span>
            ) : (
              <p className="rc-note-text">{note}</p>
            )}
          </div>
        </div>

        <div className="rc-actions">
          <button type="button" className="rc-ghost" onClick={onCancel} disabled={busy}>Cancel</button>
          <button type="button" className="rc-ghost" onClick={startOver} disabled={busy || thinking}>
            <Icon name="history" size={14} /> Start over
          </button>
          <button type="button" className="rc-primary" disabled={busy || !note.trim()}
                  onClick={() => onResolve(note.trim())}>
            <Icon name="checkCircle" size={15} /> {busy ? "Resolving..." : "Resolve issue"}
          </button>
        </div>
      </div>
    );
  }

  // ---------- Interview ----------
  return (
    <div className="rc">
      <div className="rc-head">
        <span className="rc-avatar"><Icon name="sparkles" size={15} /></span>
        <div>
          <strong>Resolution assistant</strong>
          <span>A few quick questions, then I'll write the note for you.</span>
        </div>
        <button type="button" className="rc-close" onClick={onCancel} aria-label="Close">
          <Icon name="x" size={15} />
        </button>
      </div>

      <div className="rc-log">
        {messages.map((m, i) => (
          <div key={i} className={`rc-msg rc-${m.role}`}>{m.role === "assistant" ? <RichText text={m.text} /> : m.text}</div>
        ))}
        {thinking && (
          <div className="rc-msg rc-assistant rc-typing"><i /><i /><i /></div>
        )}
        <div ref={endRef} />
      </div>

      {error && <div className="rc-error"><Icon name="alert" size={14} /> {error}</div>}

      <form className="rc-input" onSubmit={send}>
        <textarea
          rows={2}
          maxLength={2000}
          placeholder="Type your answer..."
          value={input}
          disabled={thinking}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) send(e);
          }}
        />
        <MicButton value={input} onChange={setInput} disabled={thinking} maxLength={2000} />
        <button type="submit" className="rc-send" disabled={thinking || !input.trim()} aria-label="Send">
          <Icon name="send" size={16} />
        </button>
      </form>

      {answered && (
        <button type="button" className="rc-link rc-finish" disabled={thinking}
                onClick={() => ask(messages, true)}>
          <Icon name="sparkles" size={13} /> Write the summary now
        </button>
      )}
    </div>
  );
}
