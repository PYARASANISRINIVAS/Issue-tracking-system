import { useState } from "react";
import SlaBadge from "./SlaBadge";
import Icon from "./Icons";
import PersonCard from "./PersonCard";
import { LifeCycle } from "./IssueHistory";
import { parseDbDate, formatDateTime, ago, duration } from "./dates";
import "./IssueOverview.css";

/* The top card of the issue page: what the issue is, where it stands, and the
   details that are actually filled in. Everything comes from the issue, its
   history and its comments, which the page has already loaded. */


function cls(text) {
  return (text || "").toLowerCase().replace(/\s+/g, "-");
}

export default function IssueOverview({ issue, activity = [], currentUser, source = null }) {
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

  // Only the details that have a value; "Not given" rows are left out.
  const details = [
    ["Department", issue.department],
    ["Category", issue.category && `${issue.category}${issue.sub_category ? ` › ${issue.sub_category}` : ""}`],
    ["Assigned to", issue.assigned_to ? <PersonCard username={issue.assigned_to} /> : "Not assigned"],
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
            Raised by {isMine ? "you" : issue.raised_by ? <PersonCard username={issue.raised_by} /> : "Unknown"}
            {raisedAt && <span title={formatDateTime(raisedAt)}> · {ago(raisedAt)}</span>}
          </p>
        </div>
        <div className="ov-badges">
          <span className={`ov-badge ov-status-${cls(status)}`}>{status}</span>
          <span className={`ov-badge ov-priority-${cls(priority)}`}><span className="ov-dot" />{priority}</span>
          <SlaBadge sla={issue.sla} full />
        </div>
      </div>

      {status === "Withdrawn" && (
        <p className="ov-withdrawn"><Icon name="x" size={14} /> Withdrawn by the employee. No more work is needed.</p>
      )}
      <div className="ov-cycle">
        <h2 className="ov-cycle-title">Life cycle</h2>
        <LifeCycle activity={activity} status={status} currentUser={currentUser} />
        {source && <div className="ov-cycle-foot">{source}</div>}
      </div>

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
