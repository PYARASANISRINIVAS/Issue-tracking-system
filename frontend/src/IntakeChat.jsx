import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { intakeStart, intakeReply } from "./api";
import Icon from "./Icons";
import "./IntakeChat.css";

const PRIORITIES = ["Low", "Medium", "High", "Urgent"];

// How each kind of assistant message looks.
const KINDS = {
  understood: { icon: "checkCircle", label: "Understood", tone: "purple" },
  question: { icon: "help", label: "Quick question", tone: "purple" },
  fix: { icon: "wrench", label: "Known fix", tone: "green" },
  self_help: { icon: "bulb", label: "Things to try", tone: "amber" },
  duplicates: { icon: "users", label: "Already reported", tone: "blue" },
  review: { icon: "clipboard", label: "Review", tone: "purple" },
  raised: { icon: "checkCircle", label: "Issue raised", tone: "green" },
  done: { icon: "checkCircle", label: "All done", tone: "green" },
  not_an_issue: { icon: "info", label: "Not a workplace issue", tone: "amber" },
};

const SUGGESTIONS = [
  { text: "My laptop is very slow" },
  { text: "The office Wi-Fi is not working" },
  { text: "How many leave days do I have left?" },
];

function BotAvatar() {
  return <div className="chat-avatar bot"><Icon name="sparkles" size={16} /></div>;
}

function Steps({ steps }) {
  return (
    <ol className="chat-steps">
      {steps.map((s, i) => (
        <li key={s}><span className="chat-step-num">{i + 1}</span><span>{s}</span></li>
      ))}
    </ol>
  );
}

function BotContent({ message }) {
  const { kind, text, data } = message;
  const meta = KINDS[kind];
  return (
    <>
      {meta && (
        <span className={`chat-kind ${meta.tone}`}>
          <Icon name={meta.icon} size={12} strokeWidth={2.4} />{meta.label}
        </span>
      )}
      <p>{text}</p>
      {kind === "understood" && (
        <div className="chat-understood">
          <strong>{data.title}</strong>
          <span>{data.description}</span>
        </div>
      )}
      {(kind === "fix" || kind === "self_help") && <Steps steps={data.steps} />}
      {kind === "duplicates" && (
        <ul className="chat-duplicates">
          {data.issues.map((d) => (
            <li key={d.id}>
              <span className="chat-dup-id">#{d.id}</span>
              <div>
                <strong>{d.title}</strong>
                <span className="chat-dup-meta">
                  <span className="chat-pill">{d.status}</span>
                  <Icon name="users" size={12} /> {d.affected} {d.affected === 1 ? "person" : "people"} affected
                  {d.yours && " · reported by you"}
                </span>
              </div>
            </li>
          ))}
        </ul>
      )}
      {kind === "raised" && (
        <Link className="chat-link" to="/my">View My Reports <Icon name="arrowRight" size={13} /></Link>
      )}
    </>
  );
}

function ChooseControls({ prompt, busy, onSend }) {
  const [tried, setTried] = useState([]);
  const toggle = (s) => setTried((t) => (t.includes(s) ? t.filter((x) => x !== s) : [...t, s]));
  const joinable = prompt.duplicates.filter((d) => !d.yours);

  return (
    <div className="chat-controls">
      {prompt.steps.length > 0 && (
        <fieldset className="chat-tried">
          <legend><Icon name="history" size={13} /> Tick anything you've already tried</legend>
          {prompt.steps.map((s) => (
            <label key={s} className={tried.includes(s) ? "checked" : ""}>
              <input type="checkbox" checked={tried.includes(s)} onChange={() => toggle(s)} disabled={busy} />
              <span>{s}</span>
            </label>
          ))}
        </fieldset>
      )}
      <div className="chat-buttons">
        {prompt.steps.length > 0 && (
          <button type="button" className="chat-btn success" disabled={busy}
            onClick={() => onSend({ action: "solved" })}>
            <Icon name="check" size={15} strokeWidth={2.6} /> That solved it
          </button>
        )}
        {joinable.map((d) => (
          <button key={d.id} type="button" className="chat-btn primary" disabled={busy}
            onClick={() => onSend({ action: "me_too", issue_id: d.id })}>
            <Icon name="users" size={15} /> Me too: add me to #{d.id}
          </button>
        ))}
        <button type="button" className="chat-btn" disabled={busy}
          onClick={() => onSend({ action: "continue", tried })}>
          <Icon name="help" size={15} /> I still need help
        </button>
      </div>
    </div>
  );
}

function Field({ icon, label, children }) {
  return (
    <label className="chat-field">
      <span className="chat-field-label"><Icon name={icon} size={13} /> {label}</span>
      {children}
    </label>
  );
}

function ReviewControls({ prompt, taxonomy, busy, onSend }) {
  const [draft, setDraft] = useState(prompt.draft);
  const suggested = prompt.draft;
  const categories = Object.keys(taxonomy?.[draft.department] || {});
  const subs = taxonomy?.[draft.department]?.[draft.category] || [];
  const set = (field, value) => setDraft((d) => ({ ...d, [field]: value }));

  function changeDepartment(dept) {
    const first = Object.keys(taxonomy[dept])[0];
    setDraft((d) => ({ ...d, department: dept, category: first, sub_category: null }));
  }

  function submit(e) {
    e.preventDefault();
    const { title, description, department, category, sub_category, priority } = draft;
    onSend({ action: "submit",
      draft: { title: title.trim(), description: description.trim(), department, category,
               sub_category: sub_category || null, priority } });
  }

  return (
    <form className="chat-review" onSubmit={submit}>
      <div className="chat-review-head">
        <span className="chat-review-icon"><Icon name="clipboard" size={16} /></span>
        <div>
          <strong>Review your issue</strong>
          <span>Change anything that isn't right, then raise it.</span>
        </div>
      </div>
      <Field icon="title" label="Title">
        <input value={draft.title} maxLength={200} required disabled={busy}
          onChange={(e) => set("title", e.target.value)} />
      </Field>
      <Field icon="text" label="Description">
        <textarea rows={3} value={draft.description} maxLength={5000} disabled={busy}
          onChange={(e) => set("description", e.target.value)} />
      </Field>
      <div className="chat-review-row">
        <Field icon="building" label="Department">
          <select value={draft.department} disabled={busy || !taxonomy}
            onChange={(e) => changeDepartment(e.target.value)}>
            {Object.keys(taxonomy || { [draft.department]: {} }).map((d) => <option key={d}>{d}</option>)}
          </select>
        </Field>
        <Field icon="tag" label="Category">
          <select value={draft.category} disabled={busy || !taxonomy}
            onChange={(e) => setDraft((d) => ({ ...d, category: e.target.value, sub_category: null }))}>
            {(categories.length ? categories : [draft.category]).map((c) => <option key={c}>{c}</option>)}
          </select>
        </Field>
        {subs.length > 0 && (
          <Field icon="layers" label="Sub-category">
            <select value={draft.sub_category || ""} disabled={busy}
              onChange={(e) => set("sub_category", e.target.value || null)}>
              <option value="">Not sure</option>
              {subs.map((s) => <option key={s}>{s}</option>)}
            </select>
          </Field>
        )}
      </div>
      <div className="chat-priority">
        <span className="chat-field-label"><Icon name="flag" size={13} /> Priority</span>
        <div className="chat-priority-options">
          {PRIORITIES.map((p) => (
            <button key={p} type="button" disabled={busy}
              className={`chat-priority-option ${p.toLowerCase()} ${draft.priority === p ? "selected" : ""}`}
              aria-pressed={draft.priority === p} onClick={() => set("priority", p)}>
              <span className="chat-priority-dot" />
              {p}
              {p === suggested.priority && <span className="chat-suggested"><Icon name="sparkles" size={11} /> suggested</span>}
            </button>
          ))}
        </div>
        <p className="chat-priority-reason">
          <Icon name="info" size={13} />
          <span><strong>Why {suggested.priority}:</strong> {suggested.priority_reason}</span>
        </p>
      </div>
      {prompt.actions_taken.length > 0 && (
        <p className="chat-tried-note">
          <Icon name="history" size={13} />
          <span><strong>Already tried:</strong> {prompt.actions_taken.join("; ")}</span>
        </p>
      )}
      <div className="chat-buttons">
        <button type="submit" className="chat-btn primary" disabled={busy || !draft.title.trim()}>
          <Icon name="send" size={15} /> Raise issue
        </button>
        <button type="button" className="chat-btn ghost" disabled={busy}
          onClick={() => onSend({ action: "cancel" })}>
          <Icon name="x" size={15} /> Cancel
        </button>
      </div>
    </form>
  );
}

export default function IntakeChat({ taxonomy, onUseForm }) {
  const [threadId, setThreadId] = useState(null);
  const [messages, setMessages] = useState([]);
  const [prompt, setPrompt] = useState(null);   // what the assistant is waiting for
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [unavailable, setUnavailable] = useState(false);
  const endRef = useRef(null);
  const inputRef = useRef(null);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }, [messages, busy, prompt]);

  async function call(fn, optimisticText) {
    setBusy(true);
    setError("");
    if (optimisticText) {
      setMessages((m) => [...m, { role: "user", kind: "text", text: optimisticText, pending: true }]);
    }
    try {
      const res = await fn();
      setThreadId(res.thread_id);
      setMessages(res.messages);
      setPrompt(res.prompt);
      setText("");
    } catch (err) {
      setMessages((m) => m.filter((x) => !x.pending));
      if (err.status === 503) setUnavailable(true);
      setError(err.message || "Something went wrong. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  function sendText(e) {
    e.preventDefault();
    const value = text.trim();
    if (!value || busy) return;
    // No conversation yet, or the last one ended as "not a workplace issue": start a new one.
    if (!prompt || prompt.type === "done") call(() => intakeStart(value), value);
    else call(() => intakeReply(threadId, { answer: value }), value);
  }

  function reset() {
    setThreadId(null); setMessages([]); setPrompt(null); setText(""); setError(""); setUnavailable(false);
  }

  function pickSuggestion(s) {
    setText(s);
    inputRef.current?.focus();
  }

  const firstText = messages.find((m) => m.role === "user")?.text || text;
  const notAnIssue = prompt?.type === "done" && prompt.outcome === "not_an_issue";
  const freshStart = !prompt || notAnIssue;   // the next message starts a new conversation
  const askingText = freshStart || prompt.type === "question";
  const minLength = freshStart ? 3 : 1;

  return (
    <div className="chat">
      <header className="chat-head">
        <div className="chat-head-id">
          <div className="chat-avatar bot large"><Icon name="sparkles" size={20} /></div>
          <strong>Requester Assistant</strong>
        </div>
      </header>

      <div className="chat-log" aria-live="polite">
        <div className="chat-row bot">
          <BotAvatar />
          <div className="chat-msg bot">
            <p>Hi! Tell me what's wrong. I'll look for a quick fix, or raise it with the right team.</p>
          </div>
        </div>

        {messages.length === 0 && !busy && (
          <div className="chat-suggestions">
            <div>
              {SUGGESTIONS.map((s) => (
                <button key={s.text} type="button" className="chat-chip" onClick={() => pickSuggestion(s.text)}>
                  {s.text}
                </button>
              ))}
            </div>
          </div>
        )}

        {messages.map((m, i) => (
          m.role === "user" ? (
            <div key={i} className="chat-row me">
              <div className="chat-msg me"><p>{m.text}</p></div>
            </div>
          ) : (
            <div key={i} className="chat-row bot">
              <BotAvatar />
              <div className={`chat-msg bot tone-${KINDS[m.kind]?.tone || "plain"}`}>
                <BotContent message={m} />
              </div>
            </div>
          )
        ))}

        {busy && (
          <div className="chat-row bot">
            <BotAvatar />
            <div className="chat-msg bot chat-typing" aria-label="Assistant is typing">
              <span /><span /><span />
            </div>
          </div>
        )}
        <div ref={endRef} />
      </div>

      {error && (
        <div className="chat-error" role="alert">
          <span className="chat-error-text"><Icon name="alert" size={16} /> {error}</span>
          {unavailable && (
            <button type="button" className="chat-btn" onClick={() => onUseForm(firstText)}>
              <Icon name="form" size={15} /> Fill the form myself
            </button>
          )}
        </div>
      )}

      <div className="chat-composer">
        {askingText && (
          <form className="chat-input" onSubmit={sendText}>
            <textarea
              ref={inputRef}
              rows={freshStart ? 2 : 1}
              placeholder={freshStart ? "Describe your problem…" : "Type your answer…"}
              value={text}
              maxLength={freshStart ? 3000 : 2000}
              disabled={busy}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) sendText(e);
              }}
              aria-label={freshStart ? "Describe your problem" : "Your answer"}
            />
            <button type="submit" className="chat-send" disabled={busy || text.trim().length < minLength}
              aria-label="Send" title="Send (Enter)">
              <Icon name="send" size={17} />
            </button>
          </form>
        )}
        {prompt?.type === "choose" && <ChooseControls prompt={prompt} busy={busy} onSend={(b) => call(() => intakeReply(threadId, b))} />}
        {prompt?.type === "review" && (
          <ReviewControls key={threadId} prompt={prompt} taxonomy={taxonomy} busy={busy}
            onSend={(b) => call(() => intakeReply(threadId, b))} />
        )}
        {prompt?.type === "done" && !notAnIssue && (
          <div className="chat-buttons">
            <button type="button" className="chat-btn primary" onClick={reset}>
              <Icon name="plus" size={15} strokeWidth={2.6} /> Report another problem
            </button>
          </div>
        )}
        {freshStart && !unavailable && (
          <button type="button" className="chat-form-link" onClick={() => onUseForm(text)}>
            <Icon name="form" size={13} /> Prefer a form? Fill it in yourself
          </button>
        )}
      </div>
    </div>
  );
}
