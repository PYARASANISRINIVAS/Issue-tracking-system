import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import {
  getTaxonomy, getUser, intakeChats, intakeDelete, intakeGet, intakeReply, intakeStart,
} from "./api";
import { ago, parseDbDate } from "./dates";
import Icon from "./Icons";
import MicButton from "./MicButton";
import ImagePicker from "./ImagePicker";
import RichText from "./RichText";
import { ChatImages } from "./IssueImages";
import "./AssistantWidget.css";
import { utcToLocal } from "./time";

/* The employee's AI assistant: a floating button on every page that opens a chat panel.
   Chats are saved on the server; the history view lists them and any can be reopened.
   The open chat is remembered, so it carries on across pages and visits. */

const PRIORITIES = ["Low", "Medium", "High", "Urgent"];

const KINDS = {
  understood: { icon: "checkCircle", label: "Understood", tone: "indigo" },
  question: { icon: "help", label: "Quick question", tone: "indigo" },
  fix: { icon: "wrench", label: "Known fix", tone: "green" },
  no_fix: { icon: "info", label: "No previous resolution", tone: "amber" },
  self_help: { icon: "bulb", label: "Things to try", tone: "amber" },
  duplicates: { icon: "users", label: "Already raised", tone: "blue" },
  own_issue: { icon: "clipboard", label: "You already raised this", tone: "blue" },
  alert: { icon: "alert", label: "Department alert", tone: "amber" },
  review: { icon: "clipboard", label: "Review", tone: "indigo" },
  raised: { icon: "checkCircle", label: "Ticket raised", tone: "green" },
  done: { icon: "checkCircle", label: "All done", tone: "green" },
  not_an_issue: { icon: "info", label: "Not a workplace issue", tone: "amber" },
  status: { icon: "clipboard", label: "Your issues", tone: "blue" },
  confirm_action: { icon: "help", label: "Please confirm", tone: "indigo" },
  alerts: { icon: "alert", label: "Active alerts", tone: "amber" },
  pick_action: { icon: "clipboard", label: "Your issues", tone: "blue" },
  me: { icon: "user", label: "About you", tone: "indigo" },
};

const START_CHIPS = ["Any update on my issues?", "Is anything down right now?"];

/* One of the employee's own issues, with what's happening on it. */
const PICK_LABEL = { confirm: "It's fixed", reopen: "Reopen", withdraw: "Withdraw", add_info: "Add it here" };

function IssueFacts({ f, active, busy, onAct, onClose, pick = null, info = "" }) {
  const late = f.overdue ? " · past its target time" : f.due_in ? ` · expected ${f.due_in}` : "";
  return (
    <div className="aw-card aw-issue">
      <strong>#{f.id} {f.title}</strong>
      <span>
        {f.status}{f.assigned_to ? ` · with ${f.assigned_to}` : f.status === "Open" ? " · waiting to be picked up" : ""}
        {["Open", "Acknowledged", "Working", "Reopened"].includes(f.status) ? late : ""}
      </span>
      {f.latest && <span className="aw-latest">Latest: {f.latest}</span>}
      {f.resolution_note && <span className="aw-latest">Fix: {f.resolution_note}</span>}
      <div className="aw-actions aw-mini">
        {active && pick && (
          <button type="button" className="aw-btn primary" disabled={busy}
            onClick={() => onAct({ do: pick, issue_id: f.id, info })}>
            {PICK_LABEL[pick]} #{f.id}
          </button>
        )}
        {active && !pick && f.status === "Resolved" && <>
          <button type="button" className="aw-btn success" disabled={busy} onClick={() => onAct({ do: "confirm", issue_id: f.id })}>
            <Icon name="check" size={13} strokeWidth={2.6} /> It's fixed
          </button>
          <button type="button" className="aw-btn" disabled={busy} onClick={() => onAct({ do: "reopen", issue_id: f.id })}>
            Not fixed, reopen
          </button>
        </>}
        <Link className="aw-link" to={`/issues/${f.id}`} onClick={onClose}>Open #{f.id} <Icon name="arrowRight" size={12} /></Link>
      </div>
    </div>
  );
}

const CONFIRM_LABEL = { confirm: "Yes, close it", reopen: "Yes, reopen it", withdraw: "Yes, withdraw it", add_info: "Yes, add it" };

const STATUS = {
  open: { label: "In progress", tone: "indigo" },
  raised: { label: "Ticket raised", tone: "green" },
  solved: { label: "Solved", tone: "green" },
  me_too: { label: "Joined an issue", tone: "blue" },
  existing: { label: "Already raised", tone: "blue" },
  reopened: { label: "Reopened", tone: "green" },
  alert: { label: "Covered by an alert", tone: "amber" },
  cancelled: { label: "Cancelled", tone: "grey" },
  not_an_issue: { label: "Not an issue", tone: "amber" },
};


const storeKey = () => `assistant.thread.${getUser()?.username || ""}`;

/* ---------- text that appears word by word (a streaming effect) ---------- */
function Typewriter({ text, onTick, onDone }) {
  const words = useMemo(() => (text || "").split(/(\s+)/), [text]);
  const [n, setN] = useState(0);
  useEffect(() => {
    if (n >= words.length) { onDone?.(); return undefined; }
    const prev = words[n - 2] || "";
    const pause = /[.!?:]$/.test(prev) ? 260 : /,$/.test(prev) ? 120 : 0;   // breathe after a sentence
    const t = setTimeout(() => { setN((x) => x + 2); onTick?.(); }, 75 + pause);   // a word and its space
    return () => clearTimeout(t);
  }, [n, words, onDone, onTick]);
  return <><RichText text={words.slice(0, n).join("")} /><span className="aw-caret" aria-hidden="true" /></>;
}

/* ---------- shown while the assistant works on a reply ---------- */
const THINKING = ["Thinking", "Reading your message", "Checking your issues", "Getting a reply ready"];
function Thinking() {
  const [i, setI] = useState(0);
  useEffect(() => {
    const t = setInterval(() => setI((x) => Math.min(x + 1, THINKING.length - 1)), 1800);
    return () => clearInterval(t);
  }, []);
  return (
    <div className="aw-msg aw-bot aw-thinking" role="status" aria-label="Assistant is thinking">
      <span className="aw-typing"><i /><i /><i /></span>
      <span className="aw-thinking-text" key={i}>{THINKING[i]}…</span>
    </div>
  );
}

/* ---------- one assistant message ---------- */
function BotMessage({ message, typing = false, onTick, onDone, hideSteps = false, active = false, busy = false, onAct, onClose }) {
  const { kind, text, data } = message;
  const meta = KINDS[kind];
  const [typed, setTyped] = useState(!typing);
  const finish = useCallback(() => { setTyped(true); onDone?.(); }, [onDone]);
  return (
    <div className={`aw-msg aw-bot tone-${meta?.tone || "plain"}`}>
      {meta && (
        <span className="aw-kind"><Icon name={meta.icon} size={12} strokeWidth={2.4} /> {meta.label}</span>
      )}
      <p>{typed ? <RichText text={text} /> : <Typewriter text={text} onTick={onTick} onDone={finish} />}</p>
      {typed && <>
      {kind === "understood" && (
        <div className="aw-card">
          <strong>{data.title}</strong>
          <span>{data.description}</span>
        </div>
      )}
      {(kind === "fix" || kind === "self_help") && !hideSteps && (
        <ol className="aw-steps">
          {data.steps.map((s, i) => <li key={s}><span>{i + 1}</span>{s}</li>)}
        </ol>
      )}
      {kind === "raised" && data?.attachments?.length > 0 && <ChatImages ids={data.attachments} />}
      {(kind === "raised" || kind === "done") && data?.issue_id && (
        <div className="aw-actions aw-mini">
          <Link className="aw-link" to={`/issues/${data.issue_id}`} onClick={onClose}>
            View issue #{data.issue_id} <Icon name="arrowRight" size={12} />
          </Link>
        </div>
      )}
      {kind === "status" && data.issues.map((f) => (
        <IssueFacts key={f.id} f={f} active={active} busy={busy} onAct={onAct} onClose={onClose} />
      ))}
      {kind === "pick_action" && data.issues.map((f) => (
        <IssueFacts key={f.id} f={f} active={active} busy={busy} onAct={onAct} onClose={onClose}
          pick={data.action} info={data.info} />
      ))}
      {kind === "confirm_action" && <>
        <IssueFacts f={data.issue} active={false} onClose={onClose} />
        {data.info && <div className="aw-card"><span>“{data.info}”</span></div>}
        {active && (
          <div className="aw-actions aw-mini">
            <button type="button" className={`aw-btn ${data.action === "withdraw" ? "" : "primary"}`} disabled={busy}
              onClick={() => onAct({ do: data.action, issue_id: data.issue.id, info: data.info })}>
              {CONFIRM_LABEL[data.action]}
            </button>
            <button type="button" className="aw-btn ghost" disabled={busy} onClick={() => onAct({ do: "keep" })}>No</button>
          </div>
        )}
      </>}
      {kind === "me" && data?.rows?.length > 0 && (
        <dl className="aw-card aw-me-rows">
          {data.rows.map((r) => (
            <div key={r.label}><dt>{r.label}</dt><dd>{r.value}</dd></div>
          ))}
        </dl>
      )}
      {kind === "alerts" && data.alerts.map((x) => (
        <div className="aw-card" key={x.id}>
          <strong>{x.title}</strong>
          {x.message && <span>{x.message}</span>}
          <span>{x.department}{x.ends_at ? ` · until ${utcToLocal(x.ends_at)}` : ""}</span>
        </div>
      ))}
      {kind === "own_issue" && (
        <div className="aw-card">
          <strong>#{data.issue.id} {data.issue.title}</strong>
          <span>{data.issue.status}{data.issue.assigned_to ? ` · with ${data.issue.assigned_to}` : ""}</span>
        </div>
      )}
      {kind === "alert" && (
        <div className="aw-card">
          <strong>{data.alert.title}</strong>
          {data.alert.message && <span>{data.alert.message}</span>}
          <span>
            Posted by {data.alert.created_by}
            {data.alert.ends_at ? ` · until ${utcToLocal(data.alert.ends_at)}` : ""}
          </span>
        </div>
      )}
      </>}
    </div>
  );
}

/* ---------- "you already reported this" ---------- */
function OwnIssueControls({ prompt, busy, onSend }) {
  const id = prompt.issue.id;
  return (
    <div className="aw-controls">
      <div className="aw-actions">
        {prompt.can_reopen ? (
          <button type="button" className="aw-btn primary" disabled={busy} onClick={() => onSend({ action: "reopen" })}>
            Reopen #{id}
          </button>
        ) : (
          <button type="button" className="aw-btn primary" disabled={busy} onClick={() => onSend({ action: "open" })}>
            Keep my issue #{id}
          </button>
        )}
        {prompt.can_reopen && (
          <button type="button" className="aw-btn" disabled={busy} onClick={() => onSend({ action: "open" })}>
            Leave it as is
          </button>
        )}
        <button type="button" className="aw-btn" disabled={busy} onClick={() => onSend({ action: "different" })}>
          It's a different problem
        </button>
      </div>
    </div>
  );
}

/* ---------- a department alert covers it ---------- */
function AlertControls({ busy, onSend }) {
  return (
    <div className="aw-controls">
      <div className="aw-actions">
        <button type="button" className="aw-btn success" disabled={busy} onClick={() => onSend({ action: "explained" })}>
          <Icon name="check" size={14} strokeWidth={2.6} /> No, that explains it
        </button>
        <button type="button" className="aw-btn" disabled={busy} onClick={() => onSend({ action: "raise" })}>
          Yes, raise a ticket
        </button>
      </div>
    </div>
  );
}

/* ---------- "did that help?" ---------- */
/* Fix steps one at a time: "Worked" ends the chat as solved; "Didn't work" shows the next.
   When none worked (or there were none), the employee raises the issue. */
function ChooseControls({ prompt, busy, onSend, onTick }) {
  const steps = prompt.steps;
  const [idx, setIdx] = useState(0);
  const [tried, setTried] = useState([]);
  const current = steps[idx];
  useEffect(() => { onTick?.(); }, [idx, onTick]);

  function didntWork() {
    setTried((t) => [...t, current]);
    setIdx((i) => i + 1);
  }

  return (
    <div className="aw-controls">
      {steps.length > 0 && (
        <ol className="aw-onestep-done">
          {tried.map((s, i) => (
            <li key={s}><span className="aw-x" aria-label="Didn't work">✗</span> <s>Step {i + 1}: {s}</s></li>
          ))}
        </ol>
      )}

      {current ? (
        <div className="aw-onestep" key={idx}>
          <span className="aw-onestep-count">Step {idx + 1} of {steps.length}</span>
          <p>{current}</p>
          <div className="aw-actions">
            <button type="button" className="aw-btn success" disabled={busy} onClick={() => onSend({ action: "solved" })}>
              <Icon name="check" size={14} strokeWidth={2.6} /> Worked
            </button>
            <button type="button" className="aw-btn" disabled={busy} onClick={didntWork}>
              <Icon name="x" size={14} strokeWidth={2.6} /> Didn't work
            </button>
          </div>
        </div>
      ) : steps.length > 0 && (
        <p className="aw-onestep-none">None of the steps worked. Let's get someone to fix it.</p>
      )}

      <div className="aw-actions">
        {(!current || steps.length === 0) ? (
          <button type="button" className="aw-btn primary" disabled={busy} onClick={() => onSend({ action: "continue", tried })}>
            Raise a ticket
          </button>
        ) : (
          <button type="button" className="aw-btn ghost" disabled={busy} onClick={() => onSend({ action: "continue", tried })}>
            Skip and raise a ticket
          </button>
        )}
      </div>
    </div>
  );
}

function ReviewControls({ prompt, taxonomy, busy, onSend }) {
  const [draft, setDraft] = useState(prompt.draft);
  const [images, setImages] = useState([]);
  const suggested = prompt.draft;
  const departments = Object.keys(taxonomy || { [draft.department]: {} });
  const categories = Object.keys(taxonomy?.[draft.department] || {});
  const subs = taxonomy?.[draft.department]?.[draft.category] || [];
  const set = (field) => (e) => setDraft((d) => ({ ...d, [field]: e.target.value }));

  function submit(e) {
    e.preventDefault();
    const { title, description, department, category, sub_category, priority } = draft;
    onSend({ action: "submit", draft: { title: title.trim(), description: description.trim(), department,
      category, sub_category: sub_category || null, priority, attachment_ids: images.map((i) => i.id) } });
  }

  return (
    <form className="aw-review" onSubmit={submit}>
      <div className="aw-review-head">
        <Icon name="clipboard" size={15} />
        <div><strong>Check your issue</strong><span>Change anything that isn't right.</span></div>
      </div>
      <label className="aw-field"><span>Title</span>
        <input value={draft.title} maxLength={200} required disabled={busy} onChange={set("title")} />
      </label>
      <label className="aw-field"><span>Description</span>
        <span className="mic-field">
          <textarea rows={3} value={draft.description} maxLength={5000} disabled={busy} onChange={set("description")} />
          <MicButton className="in-field" value={draft.description} maxLength={5000} disabled={busy}
            onChange={(t) => setDraft((d) => ({ ...d, description: t }))} />
        </span>
      </label>
      <div className="aw-row">
        <label className="aw-field"><span>Department</span>
          <select value={draft.department} disabled={busy || !taxonomy}
            onChange={(e) => {
              const dept = e.target.value;
              setDraft((d) => ({ ...d, department: dept, category: Object.keys(taxonomy[dept])[0], sub_category: null }));
            }}>
            {departments.map((d) => <option key={d}>{d}</option>)}
          </select>
        </label>
        <label className="aw-field"><span>Category</span>
          <select value={draft.category} disabled={busy || !taxonomy}
            onChange={(e) => setDraft((d) => ({ ...d, category: e.target.value, sub_category: null }))}>
            {(categories.length ? categories : [draft.category]).map((c) => <option key={c}>{c}</option>)}
          </select>
        </label>
      </div>
      {subs.length > 0 && (
        <label className="aw-field"><span>Sub-category</span>
          <select value={draft.sub_category || ""} disabled={busy}
            onChange={(e) => setDraft((d) => ({ ...d, sub_category: e.target.value || null }))}>
            <option value="">Not sure</option>
            {subs.map((s) => <option key={s}>{s}</option>)}
          </select>
        </label>
      )}
      <div className="aw-field">
        <span>Priority</span>
        <div className="aw-priority" role="group" aria-label="Priority">
          {PRIORITIES.map((p) => (
            <button key={p} type="button" disabled={busy} aria-pressed={draft.priority === p}
              className={`p-${p.toLowerCase()}`} onClick={() => setDraft((d) => ({ ...d, priority: p }))}>
              {p}
            </button>
          ))}
        </div>
        <small className="aw-why"><Icon name="sparkles" size={11} /> Suggested {suggested.priority}: {suggested.priority_reason}</small>
      </div>
      <div className="aw-field">
        <span>Photo or screenshot</span>
        <ImagePicker value={images} onChange={setImages} disabled={busy} compact />
      </div>
      <div className="aw-actions">
        <button type="submit" className="aw-btn primary" disabled={busy || !draft.title.trim()}>
          <Icon name="send" size={14} /> Raise ticket
        </button>
        <button type="button" className="aw-btn ghost" disabled={busy} onClick={() => onSend({ action: "cancel" })}>
          Cancel
        </button>
      </div>
    </form>
  );
}

/* ---------- the list of saved chats ---------- */
function History({ chats, loading, currentId, onOpen, onDelete, onNew }) {
  if (loading && !chats) return <p className="aw-muted aw-pad">Loading your chats…</p>;
  if (!chats?.length) {
    return (
      <div className="aw-empty">
        <Icon name="chat" size={26} />
        <strong>No chats yet</strong>
        <span>Your conversations with the assistant are saved here.</span>
        <button type="button" className="aw-btn primary" onClick={onNew}><Icon name="plus" size={14} /> Start a chat</button>
      </div>
    );
  }
  return (
    <ul className="aw-history">
      {chats.map((c) => {
        const s = STATUS[c.status] || STATUS.open;
        const when = parseDbDate(c.updated_at || c.created_at);
        return (
          <li key={c.thread_id} className={c.thread_id === currentId ? "current" : ""}>
            <button type="button" className="aw-history-item" onClick={() => onOpen(c.thread_id)}>
              <span className={`aw-history-icon tone-${s.tone}`}><Icon name="chat" size={15} /></span>
              <span className="aw-history-text">
                <strong>{c.title || "New chat"}</strong>
                <small>
                  <span className={`aw-status tone-${s.tone}`}>{s.label}{c.issue_id ? ` #${c.issue_id}` : ""}</span>
                  {when && <> · {ago(when)}</>}
                </small>
              </span>
            </button>
            <button type="button" className="aw-icon-btn aw-delete" onClick={() => onDelete(c)}
              aria-label={`Delete chat: ${c.title}`} title="Delete chat">
              <Icon name="trash" size={14} />
            </button>
          </li>
        );
      })}
    </ul>
  );
}

export default function AssistantWidget() {
  const navigate = useNavigate();
  const location = useLocation();

  // On the report page, line the button up with the bottom of the form card.
  // Elsewhere the default height from the CSS is used.
  useEffect(() => {
    const root = document.documentElement;
    const place = () => {
      const card = document.querySelector(".rf-card");
      const fab = document.querySelector(".aw-fab");
      const box = card?.getBoundingClientRect();
      // Only when the button fits beside the form, so it never covers the Submit button.
      const fits = box && fab && box.right + 16 + fab.offsetWidth + 64 <= window.innerWidth;
      if (!fits || window.innerWidth <= 560) { root.style.removeProperty("--aw-bottom"); return; }
      const gap = window.innerHeight - box.bottom;
      root.style.setProperty("--aw-bottom", `${Math.max(16, Math.round(gap) - 72)}px`);   // a little below the form's bottom
    };
    const schedule = place;
    schedule();
    const late = setTimeout(schedule, 300);   // after the form has loaded its options
    const watch = new ResizeObserver(schedule);
    watch.observe(document.body);
    window.addEventListener("resize", schedule);
    window.addEventListener("scroll", schedule, true);
    return () => {
      clearTimeout(late); watch.disconnect();
      window.removeEventListener("resize", schedule);
      window.removeEventListener("scroll", schedule, true);
      root.style.removeProperty("--aw-bottom");
    };
  }, [location.pathname]);
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState(null);   // "Raise an issue", written letter by letter after sign-in
  const [view, setView] = useState("chat");   // "chat" | "history"
  const [threadId, setThreadId] = useState(() => localStorage.getItem(storeKey()));
  const [messages, setMessages] = useState([]);
  const [prompt, setPrompt] = useState(null);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [unavailable, setUnavailable] = useState(false);
  const [taxonomy, setTaxonomy] = useState(null);
  const [chats, setChats] = useState(null);
  const [chatsLoading, setChatsLoading] = useState(false);
  const [loadedId, setLoadedId] = useState(null);
  const endRef = useRef(null);
  const inputRef = useRef(null);
  // Messages shown in full so far. New assistant messages type out one after another;
  // buttons and the message box wait until they're done. A chat opened from history shows at once.
  const [revealed, setRevealed] = useState(0);
  const shownRef = useRef(0);
  const scrollEnd = useCallback(() => endRef.current?.scrollIntoView({ block: "end" }), []);
  const atRef = useRef(0);
  const advance = useCallback(() => setRevealed(atRef.current + 1), []);

  const remember = (id) => {
    setThreadId(id);
    if (id) localStorage.setItem(storeKey(), id);
    else localStorage.removeItem(storeKey());
  };

  const show = useCallback((res, animate = false) => {
    // A finished chat is deleted on the server: keep it on screen in this tab only.
    remember(res.prompt?.type === "done" ? null : res.thread_id);
    setLoadedId(res.thread_id);
    setMessages(res.messages);
    setPrompt(res.prompt);
    const keep = animate ? Math.min(shownRef.current, res.messages.length) : res.messages.length;
    setRevealed(keep);
  }, []);
  // The employee's own messages need no typing: skip past them.
  let at = revealed;
  while (at < messages.length && messages[at].role === "user") at += 1;
  const settled = at >= messages.length;
  useEffect(() => {
    shownRef.current = messages.filter((m) => !m.pending).length;
    atRef.current = at;
  });
  // While the employee works through the steps one by one, the list isn't shown in full too.
  const lastStepsAt = messages.map((m) => m.kind === "fix" || m.kind === "self_help").lastIndexOf(true);


  // Once per visit (and after every sign-in): 2 seconds in, open the assistant and
  // type "Raise an issue" into the message box's placeholder.
  useEffect(() => {
    if (sessionStorage.getItem("assistant.autoOpened")) return;
    const timers = [];
    timers.push(setTimeout(() => {
      sessionStorage.setItem("assistant.autoOpened", "1");   // set here, so React's double start in dev can't skip it
      setOpen(true);
      setView("chat");
      setTyped("");
      const line = "Raise a ticket…";
      for (let i = 1; i <= line.length; i++) timers.push(setTimeout(() => setTyped(line.slice(0, i)), 300 + i * 70));
      timers.push(setTimeout(() => setTyped(null), 300 + (line.length + 1) * 70));
    }, 2000));
    return () => timers.forEach(clearTimeout);
  }, []);

  // Other pages can open the assistant, optionally with text ready to send.
  useEffect(() => {
    const onOpen = (e) => {
      setOpen(true);
      setView("chat");
      if (e.detail?.text) {
        // New text is a new problem: start a fresh chat with it ready to send.
        localStorage.removeItem(storeKey());
        setThreadId(null);
        setLoadedId(null);
        setMessages([]);
        setPrompt(null);
        setError("");
        setText(e.detail.text);
      }
    };
    window.addEventListener("assistant:open", onOpen);
    return () => window.removeEventListener("assistant:open", onOpen);
  }, []);

  // On first open: the taxonomy for the review form, and the chat that was open last time.
  useEffect(() => {
    if (!open) return;
    if (!taxonomy) getTaxonomy().then((t) => setTaxonomy(t.departments)).catch(() => {});
    if (threadId && loadedId !== threadId) {
      intakeGet(threadId).then(show).catch(() => { remember(null); setLoadedId(null); });
    }
  }, [open, threadId, loadedId, taxonomy, show]);

  useEffect(() => {
    if (open && view === "chat") endRef.current?.scrollIntoView({ block: "end" });
  }, [messages, busy, prompt, open, view, at]);

  async function loadChats() {
    setChatsLoading(true);
    try {
      setChats(await intakeChats());
    } catch {
      setChats([]);
    } finally {
      setChatsLoading(false);
    }
  }

  async function call(fn, optimistic) {
    setBusy(true);
    setError("");
    if (optimistic) setMessages((m) => [...m, { role: "user", text: optimistic, pending: true }]);
    try {
      show(await fn(), true);
      setText("");
      setChats(null);   // the history is out of date now
    } catch (err) {
      setMessages((m) => m.filter((x) => !x.pending));
      if (err.status === 503) setUnavailable(true);
      setError(err.message || "Something went wrong. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  const notAnIssue = prompt?.type === "done" && prompt.outcome === "not_an_issue";
  const freshStart = !prompt || notAnIssue;
  const finished = prompt?.type === "done" && !notAnIssue;
  const askingText = freshStart || prompt?.type === "question";

  function send(e, chip) {
    e?.preventDefault();
    const value = (chip ?? text).trim();
    if (!value || busy) return;
    if (freshStart) {
      setMessages(notAnIssue ? messages : []);
      call(() => intakeStart(value), value);
    } else {
      call(() => intakeReply(threadId, { answer: value }), value);
    }
  }

  function newChat() {
    remember(null);
    setLoadedId(null);
    setMessages([]);
    setPrompt(null);
    setText("");
    setError("");
    setUnavailable(false);
    setView("chat");
    setTimeout(() => inputRef.current?.focus(), 0);
  }

  function openChat(id) {
    setView("chat");
    setError("");
    if (id === loadedId) return;
    setBusy(true);
    intakeGet(id).then(show).catch((err) => setError(err.message || "Could not open that chat."))
      .finally(() => setBusy(false));
  }

  async function deleteChat(c) {
    if (!window.confirm(`Delete this chat?\n\n"${c.title}"\n\nAny issue it raised is kept.`)) return;
    try {
      await intakeDelete(c.thread_id);
      setChats((list) => list.filter((x) => x.thread_id !== c.thread_id));
      if (c.thread_id === threadId) newChat();
      setView("history");
    } catch (err) {
      setError(err.message || "Could not delete the chat.");
    }
  }

  function useForm() {
    setOpen(false);
    navigate("/report", { state: { prefill: text.trim() || messages.find((m) => m.role === "user")?.text || "" } });
  }

  function toggleHistory() {
    if (view === "history") { setView("chat"); return; }
    setView("history");
    loadChats();
  }

  return (
    <>
      {open && (
        <section className="aw-panel" role="dialog" aria-label="Request Assistant">
          <header className="aw-head">
            <span className="aw-logo"><Icon name="sparkles" size={18} className="aw-glow" /></span>
            <div className="aw-head-text">
              <strong>{view === "history" ? "Your chats" : "Request Assistant"}</strong>
              <span>{view === "history" ? "Saved conversations" : "Here to help"}</span>
            </div>
            <button type="button" className={`aw-icon-btn ${view === "history" ? "on" : ""}`} onClick={toggleHistory}
              aria-label="Chat history" title="Chat history"><Icon name="history" size={17} /></button>
            <button type="button" className="aw-icon-btn" onClick={newChat} aria-label="New chat" title="New chat">
              <Icon name="plus" size={17} />
            </button>
            <button type="button" className="aw-icon-btn" onClick={() => setOpen(false)} aria-label="Close" title="Close">
              <Icon name="x" size={17} />
            </button>
          </header>

          {view === "history" ? (
            <div className="aw-body">
              <History chats={chats} loading={chatsLoading} currentId={threadId}
                onOpen={openChat} onDelete={deleteChat} onNew={newChat} />
            </div>
          ) : (
            <>
              <div className="aw-body aw-log" aria-live="polite">
                <div className="aw-line">
                  <span className="aw-avatar"><Icon name="sparkles" size={13} /></span>
                  <div className="aw-msg aw-bot">
                    <p>Hi {getUser()?.username}! Tell me what's wrong to raise a ticket, or ask me about one you've raised.</p>
                  </div>
                </div>
                {messages.length === 0 && !busy && (
                  <div className="aw-chips">
                    {START_CHIPS.map((c) => (
                      <button key={c} type="button" className="aw-chip" onClick={() => send(null, c)}>{c}</button>
                    ))}
                  </div>
                )}

                {messages.slice(0, at + 1).map((m, i) => (
                  m.role === "user" ? (
                    <div key={i} className="aw-line me"><div className="aw-msg aw-me"><p>{m.text}</p></div></div>
                  ) : (
                    <div key={i} className="aw-line">
                      <span className="aw-avatar"><Icon name="sparkles" size={13} /></span>
                      <BotMessage message={m} typing={i === at} onTick={scrollEnd} onDone={advance}
                        hideSteps={prompt?.type === "choose" && i === lastStepsAt}
                        active={settled && prompt?.type === "question" && i === messages.length - 1} busy={busy}
                        onAct={(b) => call(() => intakeReply(threadId, b))} onClose={() => setOpen(false)} />
                    </div>
                  )
                ))}

                {busy && (
                  <div className="aw-line">
                    <span className="aw-avatar"><Icon name="sparkles" size={13} /></span>
                    <Thinking />
                  </div>
                )}

                {settled && prompt?.type === "own_issue" && (
                  <OwnIssueControls prompt={prompt} busy={busy} onSend={(b) => call(() => intakeReply(threadId, b))} />
                )}
                {settled && prompt?.type === "alert" && (
                  <AlertControls busy={busy} onSend={(b) => call(() => intakeReply(threadId, b))} />
                )}
                {settled && prompt?.type === "choose" && (
                  <ChooseControls key={loadedId} prompt={prompt} busy={busy} onTick={scrollEnd}
                    onSend={(b) => call(() => intakeReply(threadId, b))} />
                )}
                {settled && prompt?.type === "review" && (
                  <ReviewControls key={threadId} prompt={prompt} taxonomy={taxonomy} busy={busy}
                    onSend={(b) => call(() => intakeReply(threadId, b))} />
                )}
                {settled && finished && (
                  <div className="aw-actions aw-finished">
                    {prompt.issue_id && (
                      <Link className="aw-btn primary" to={`/issues/${prompt.issue_id}`} onClick={() => setOpen(false)}>
                        View issue #{prompt.issue_id} <Icon name="arrowRight" size={14} />
                      </Link>
                    )}
                    <button type="button" className="aw-btn" onClick={newChat}><Icon name="plus" size={14} /> New chat</button>
                  </div>
                )}
                <div ref={endRef} />
              </div>

              {error && (
                <div className="aw-error" role="alert">
                  <Icon name="alert" size={15} /> <span>{error}</span>
                  {unavailable && <button type="button" onClick={useForm}>Use the form</button>}
                </div>
              )}

              {askingText && (
                <form className="aw-composer" onSubmit={send}>
                  <textarea ref={inputRef} rows={1} value={text} disabled={busy}
                    maxLength={freshStart ? 3000 : 2000}
                    placeholder={freshStart ? (typed ?? "Raise a ticket…") : "Type your message…"}
                    aria-label={freshStart ? "Describe your problem" : "Your answer"}
                    onChange={(e) => setText(e.target.value)}
                    onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) send(e); }} />
                  <MicButton value={text} onChange={setText} disabled={busy} maxLength={freshStart ? 3000 : 2000} />
                  <button type="submit" className="aw-send" aria-label="Send" title="Send (Enter)"
                    disabled={busy || !text.trim()}>
                    <Icon name="send" size={16} />
                  </button>
                </form>
              )}
              {freshStart && !unavailable && location.pathname !== "/report" && (
                <button type="button" className="aw-form-link" onClick={useForm}>
                  <Icon name="form" size={13} /> Prefer a form? Fill it in yourself
                </button>
              )}
            </>
          )}
        </section>
      )}

      <button type="button" className={`aw-fab ${open ? "open" : ""}`} onClick={() => setOpen((o) => !o)}
        aria-label={open ? "Close the Request Assistant" : "Open the Request Assistant"} aria-expanded={open}>
        <Icon name={open ? "x" : "sparkles"} size={18} className={open ? "" : "aw-glow"} />
        {!open && <span className="aw-fab-label">Assistant</span>}
      </button>
    </>
  );
}
