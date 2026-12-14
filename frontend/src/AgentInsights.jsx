import { useCallback, useEffect, useState } from "react";
import RichText from "./RichText";
import { getIssueHints } from "./api";
import Icon from "./Icons";
import Modal from "./Modal";
import { ChatButton, PastIssues } from "./IssueHistory";
import { formatShort } from "./dates";
import "./AgentInsights.css";

/* For agents and managers on the issue page, in this order:
   this issue's history, then AI hints (summary + ask first). Likely causes, company
   records, the requester's past issues and the assistant chat open in pop-ups. */

const shortDate = formatShort;

// ---------- pop-up contents ----------

const KIND_LABEL = {
  understood: "Understood", question: "Asked", fix: "Showed a known fix", self_help: "Suggested steps",
  duplicates: "Showed similar open issues", review: "Prepared the issue", raised: "Raised",
  not_an_issue: "Not a workplace issue", done: "Done",
};

// The assistant's side in one short line: steps are already listed under
// "Already tried", so they are not repeated here.
function botLine(m) {
  const d = m.data || {};
  if (m.kind === "understood") return d.title || m.text;
  if (Array.isArray(d.steps)) return `${d.steps.length} steps to try (listed above)`;
  if (Array.isArray(d.issues)) return d.issues.map((x) => `#${x.id} ${x.title}`).join("; ");
  if (m.kind === "review") return "Showed the issue draft to check";
  return m.text;
}

function IntakeDetails({ intake: it, priority }) {
  return (
    <>
      {it.original_text && <blockquote className="ai-pop-quote">“{it.original_text}”</blockquote>}
      <dl className="ai-pop-stats">
        {it.urgency && <div><dt>Impact</dt><dd>{it.urgency}</dd></div>}
        {it.scope && <div><dt>Who's affected</dt><dd>{it.scope}</dd></div>}
        {it.priority_suggested && (
          <div>
            <dt>Priority</dt>
            <dd>{it.priority_changed ? `Suggested ${it.priority_suggested}, chose ${priority}` : it.priority_suggested}</dd>
          </div>
        )}
      </dl>

      <h3 className="ai-pop-sub">Already tried</h3>
      {it.actions_taken.length === 0 ? (
        <p className="ai-empty">Nothing ticked as tried.</p>
      ) : (
        <ul className="ai-tried">
          {it.actions_taken.map((s) => <li key={s}><Icon name="check" size={13} strokeWidth={2.6} /> {s}</li>)}
        </ul>
      )}

      {it.transcript.length > 0 && (
        <>
          <h3 className="ai-pop-sub">Conversation</h3>
          <ol className="ai-transcript">
            {it.transcript.map((m, i) => {
              const me = m.role === "user";
              return (
                <li key={i} className={me ? "me" : "bot"}>
                  <span className="ai-tx-who">{me ? "Employee" : KIND_LABEL[m.kind] || "Assistant"}</span>
                  <p>{me ? m.text : <RichText text={botLine(m)} />}</p>
                </li>
              );
            })}
          </ol>
        </>
      )}
    </>
  );
}
const BAD = /out of stock|expired|ended|overdue|on hold|failed|rejected|^no$|in repair|under maintenance/i;
const WARN = /^low$|processed|submitted|pending|renewal due/i;
const GOOD = /in stock|credited|^valid|^yes$|^any$|^paid$|approved|^active$|in use|available/i;

function cellClass(value) {
  const text = String(value ?? "");
  if (BAD.test(text)) return "rec-bad";
  if (WARN.test(text)) return "rec-warn";
  if (GOOD.test(text)) return "rec-good";
  return "";
}

function formatCell(value, isMoney) {
  if (value === null || value === undefined || value === "") return "—";
  if (isMoney && typeof value === "number") return "₹" + value.toLocaleString("en-IN", { maximumFractionDigits: 2 });
  if (typeof value === "number") return Number.isInteger(value) ? value : value.toFixed(1);
  return value;
}

function RecordsDetails({ hints, at }) {
  return (
    <>
      {(hints.records || []).map((record, k) => {
        const money = new Set(record.money || []);
        const hidden = new Set(record.private || []);
        return (
          <div key={`${record.tool}-${k}`} className="ai-rec">
            <h3 className="ai-pop-sub">{record.title}</h3>
            {record.rows.length === 0 ? (
              <p className="ai-empty">{record.empty}</p>
            ) : (
              <div className="rec-scroll">
                <table className="rec-table">
                  <thead>
                    <tr>
                      {record.columns.map((c) => (
                        <th key={c} title={hidden.has(c) ? "Only you see this; it is not sent to the AI" : undefined}>
                          {c}{hidden.has(c) && " *"}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {record.rows.map((row, i) => (
                      <tr key={i}>
                        {row.map((v, j) => (
                          <td key={j} className={money.has(record.columns[j]) ? "rec-money" : ""}>
                            <span className={cellClass(v)}>{formatCell(v, money.has(record.columns[j]))}</span>
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        );
      })}
      <p className="ai-footnote">
        Records of the employee who raised this issue{at && `, as of ${shortDate(at)}`}.
        Columns marked * are shown only to you and never sent to the AI.
      </p>
    </>
  );
}

function AllCauses({ causes }) {
  return (
    <ol className="ai-causes">
      {causes.map((c, i) => (
        <li key={i}>
          <span className="ai-cause-num">{i + 1}</span>
          <div>
            <strong>{c.cause} <em className={`ai-tag ${c.likelihood}`}>{c.likelihood}</em></strong>
            <span>{c.check}</span>
          </div>
        </li>
      ))}
    </ol>
  );
}

// ---------- AI hints ----------

function Hints({ state, department, canRoute, onRoute, onRefresh, actions }) {
  const h = state.hints;
  const misrouted = h && h.suggested_department !== department;
  // Always starts folded; the buttons below stay visible either way.
  const [open, setOpen] = useState(false);
  const toggle = () => setOpen((o) => !o);

  return (
    <section className={`ai-card ai-hints ${open ? "is-open" : "is-closed"}`}>
      <header className="ai-card-head">
        <button type="button" className="ai-fold" onClick={toggle} aria-expanded={open} aria-controls="ai-hints-body">
          <span className="ai-card-icon glow"><Icon name="sparkles" size={15} /></span>
          <h3>AI hints</h3>
          {!open && h?.answer_from_records?.points?.length > 0 && <span className="ai-fold-tag">Answer found</span>}
          <span className="ai-fold-chevron"><Icon name="arrowRight" size={14} /></span>
        </button>
        <button type="button" className="ai-refresh" onClick={onRefresh} disabled={state.loading}
          title="Make new hints" aria-label="Make new hints">
          <Icon name="refresh" size={13} /> {state.loading && h ? "Thinking…" : ""}
        </button>
      </header>

      {open && (<div id="ai-hints-body">
      {state.loading && !h && (
        <div className="ai-skeleton" aria-label="Loading hints"><span /><span /><span /></div>
      )}
      {state.error && <p className="ai-error"><Icon name="alert" size={14} /> {state.error}</p>}

      {h && (
        <>
          {h.answer_from_records?.points?.length > 0 && (
            <div className="ai-answer">
              <h4 className="ai-mini-head"><Icon name="checkCircle" size={13} /> From the company records</h4>
              <ul className="ai-answer-points">
                {h.answer_from_records.points.map((p) => {
                  const at = p.indexOf(":");
                  const tidy = (s) => s.replace(/(\d+)\.0\b/g, "$1");   // "4.0 days" -> "4 days"
                  return (
                    <li key={p}>
                      {at > 0 ? <><span>{p.slice(0, at)}</span><strong>{tidy(p.slice(at + 1).trim())}</strong></> : <strong>{tidy(p)}</strong>}
                    </li>
                  );
                })}
              </ul>
              {h.answer_from_records.action && (
                <p className="ai-answer-action"><Icon name="arrowRight" size={13} /> <span><b>What to do:</b> {h.answer_from_records.action}</span></p>
              )}
            </div>
          )}
          {/* The summary would only repeat the answer from the records, so it shows only without one. */}
          {!(h.answer_from_records?.points?.length > 0) && <p className="ai-summary">{h.summary}</p>}

          {misrouted && (
            <div className="ai-misrouted">
              <Icon name="alert" size={14} />
              <span>Better fit: <strong>{h.suggested_department} › {h.suggested_category}</strong>. {h.department_reason}</span>
              {canRoute && (
                <button type="button" onClick={() => onRoute(h.suggested_department)}>
                  Send to {h.suggested_department}
                </button>
              )}
            </div>
          )}

          {h.questions_for_requester.length > 0 && (
            <>
              <h4 className="ai-mini-head">Ask first</h4>
              <ul className="ai-points">
                {h.questions_for_requester.map((q) => <li key={q}>{q}</li>)}
              </ul>
            </>
          )}

        </>
      )}

      </div>)}
      <div className="ai-actions">{actions}</div>
    </section>
  );
}

/* "Raised with the form", or a button that opens the assistant chat that came before the issue.
   Shown in the life cycle on the issue page. */
export function IntakeChat({ intake, priority }) {
  const [open, setOpen] = useState(false);
  if (!intake) return null;
  return (
    <>
      <ChatButton intake={intake} onShowChat={() => setOpen(true)} />
      {open && (
        <Modal title="Before raising: the assistant chat" onClose={() => setOpen(false)}>
          <IntakeDetails intake={intake} priority={priority} />
        </Modal>
      )}
    </>
  );
}

export default function AgentInsights({ issue, ctx, error, canRoute, onRoute }) {
  const [popup, setPopup] = useState(null);   // "causes" | "records" | "user"
  const [hint, setHint] = useState({ loading: true, error: "", hints: null, at: null });

  const fetchHints = useCallback((refresh) => getIssueHints(issue.id, refresh)
    .then((res) => setHint({ loading: false, error: "", hints: res.hints, at: res.generated_at }))
    .catch((err) => setHint((s) => ({ ...s, loading: false, error: err.message || "Couldn't load AI hints." }))),
  [issue.id]);

  useEffect(() => { fetchHints(false); }, [fetchHints]);

  function refreshHints() {
    setHint((s) => ({ ...s, loading: true, error: "" }));
    fetchHints(true);
  }

  const close = useCallback(() => setPopup(null), []);
  const records = hint.hints?.records || [];
  const causes = hint.hints?.likely_causes || [];

  return (
    <>
      {error && <p className="ai-error"><Icon name="alert" size={14} /> {error}</p>}

      <Hints state={hint} department={issue.department} canRoute={canRoute} onRoute={onRoute}
        onRefresh={refreshHints} actions={(
          <>
            {causes.length > 0 && (
              <button type="button" className="ai-chip ai-chip-help" onClick={() => setPopup("causes")}>
                <Icon name="bulb" size={14} /> Need help? Likely causes
              </button>
            )}
            {records.length > 0 && (
              <button type="button" className="ai-chip" onClick={() => setPopup("records")}>
                <Icon name="clipboard" size={14} /> Company records
              </button>
            )}
            {ctx?.requester && (
              <button type="button" className="ai-chip" onClick={() => setPopup("user")}>
                <Icon name="user" size={14} /> User history
              </button>
            )}
          </>
        )} />

      {popup === "records" && hint.hints && (
        <Modal title="Company records" onClose={close} wide><RecordsDetails hints={hint.hints} at={hint.at} /></Modal>
      )}
      {popup === "user" && ctx?.requester && (
        <Modal title={`User history: ${ctx.requester.username}`} onClose={close}>
          <PastIssues requester={ctx.requester} affected={ctx.affected_users || []} />
        </Modal>
      )}
      {popup === "causes" && hint.hints && (
        <Modal title="Likely causes and how to check" onClose={close}>
          <AllCauses causes={hint.hints.likely_causes} />
          <p className="ai-footnote">AI suggestions, not facts. Check before acting.{hint.at && ` Made ${shortDate(hint.at)}.`}</p>
        </Modal>
      )}
    </>
  );
}
