import { useState } from "react";
import Icon from "./Icons";
import { parseDbDate, formatDateTime, ago, duration } from "./dates";
import "./IssueOverview.css";

/* The top card of the issue page: what the issue is, where it stands, and the
   details that are actually filled in. Everything comes from the issue, its
   history and its comments, which the page has already loaded. */

const STEPS = ["Open", "Acknowledged", "Working", "Resolved", "Closed"];
const STEP_ICONS = ["flag", "inbox", "wrench", "checkCircle", "checkCircle"];

function stepIndex(status) {
  if (status === "Reopened") return 0;
  const i = STEPS.indexOf(status);
  return i < 0 ? 0 : i;
}

function cls(text) {
  return (text || "").toLowerCase().replace(/\s+/g, "-");
}

export default function IssueOverview({ issue, activity = [], currentUser }) {
  const [now] = useState(() => Date.now());   // read once, so renders stay pure
  const status = issue.status || "Open";
  const priority = issue.priority || "Medium";
  const byTime = [...activity].sort((a, b) => (a.id ?? 0) - (b.id ?? 0));
  const raisedEntry = parseDbDate(byTime.find((a) => a.action === "raised")?.created_at);
  const createdAt = parseDbDate(issue.created_at);
  const raisedAt = raisedEntry && createdAt ? (raisedEntry < createdAt ? raisedEntry : createdAt) : raisedEntry || createdAt;

  const lastResolved = [...byTime].reverse().find((a) => a.to_status === "Resolved");
  const resolvedAt = ["Resolved", "Closed"].includes(status) && lastResolved ? parseDbDate(lastResolved.created_at) : null;

  const isMine = issue.raised_by && issue.raised_by === currentUser;
  const current = stepIndex(status);

  // Only the details that have a value; "Not given" rows are left out.
  const details = [
    ["Department", issue.department],
    ["Category", issue.category && `${issue.category}${issue.sub_category ? ` › ${issue.sub_category}` : ""}`],
    ["Assigned to", issue.assigned_to || "Not assigned"],
    [resolvedAt ? "Time to resolve" : "Open for",
      status === "Withdrawn" ? null : resolvedAt && raisedAt ? duration(resolvedAt - raisedAt) : raisedAt ? duration(now - raisedAt) : null],
  ].filter(([, value]) => value);

  return (
    <section className="ov-card">
      <div className="ov-top">
        <div className="ov-heading">
          <span className="ov-id">#{issue.id}</span>
          <h1>{issue.title}</h1>
          <p className="ov-meta">
            Raised by {isMine ? "you" : issue.raised_by || "Unknown"}
            {raisedAt && <span title={formatDateTime(raisedAt)}> · {ago(raisedAt)}</span>}
          </p>
        </div>
        <div className="ov-badges">
          <span className={`ov-badge ov-status-${cls(status)}`}>{status}</span>
          <span className={`ov-badge ov-priority-${cls(priority)}`}><span className="ov-dot" />{priority}</span>
        </div>
      </div>

      {status === "Withdrawn" ? (
        <p className="ov-withdrawn"><Icon name="x" size={14} /> Withdrawn by the employee. No more work is needed.</p>
      ) : (
        <ol className="ov-flow" aria-label={`Progress: ${status}`}>
          {STEPS.map((step, i) => {
            const state = i < current || status === "Closed" ? "done" : i === current ? "current" : "todo";
            const label = i === 0 && status === "Reopened" ? "Reopened" : step;
            return (
              <li key={step} className={`ov-flow-${state}`} aria-current={state === "current" ? "step" : undefined}>
                <span className="ov-flow-icon"><Icon name={state === "done" ? "check" : STEP_ICONS[i]} size={14} strokeWidth={2.2} /></span>
                <span className="ov-flow-label">{label}</span>
              </li>
            );
          })}
        </ol>
      )}

      <dl className="ov-details">
        {details.map(([label, value]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd className={value === "Not assigned" ? "ov-muted" : ""}>{value}</dd>
          </div>
        ))}
      </dl>

      <p className="ov-description">{issue.description || "No description provided."}</p>

      {issue.resolution_note && (
        <div className="ov-resolution">
          <strong><Icon name="check" size={14} /> Resolution</strong>
          {resolvedAt && <span className="ov-dim"> · {formatDateTime(lastResolved.created_at)}</span>}
          <p>{issue.resolution_note}</p>
        </div>
      )}
    </section>
  );
}
