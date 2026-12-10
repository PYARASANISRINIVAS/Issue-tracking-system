import Icon from "./Icons";
import { parseDbDate as parseTime, ago, duration } from "./dates";
import "./IssueTimeline.css";
import { describe, actorName } from "./timelineText";

/* The issue's history, newest first, grouped by day, in plain words.
   Used on the issue page (employees, agents, managers) and in My Reports. */

function dayLabel(d) {
  const today = new Date();
  const yesterday = new Date();
  yesterday.setDate(today.getDate() - 1);
  if (d.toDateString() === today.toDateString()) return "Today";
  if (d.toDateString() === yesterday.toDateString()) return "Yesterday";
  return d.toLocaleDateString("en-IN", { weekday: "short", day: "2-digit", month: "short", year: "numeric" });
}

function timeLabel(d) {
  return d.toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" });
}

function StatusPill({ status }) {
  if (!status) return null;
  return <span className={`tl-pill tl-pill-${status.toLowerCase().replace(/\s+/g, "-")}`}>{status}</span>;
}

export default function IssueTimeline({ activity, currentUser, compact = false }) {
  const items = (activity || [])
    .map((item) => ({ ...item, time: parseTime(item.created_at) }))
    .sort((a, b) => (b.time?.getTime() || 0) - (a.time?.getTime() || 0) || (b.id || 0) - (a.id || 0));

  if (items.length === 0) {
    return <div className="tl-empty"><Icon name="history" size={18} /> No history yet.</div>;
  }

  // Summary: when it was raised, how many updates, and how long it took to resolve.
  const raised = items.find((i) => i.action === "raised")?.time || items[items.length - 1].time;
  const resolvedAt = items.find((i) => i.to_status === "Resolved" || i.action === "confirmed_closed")?.time;

  const groups = [];
  for (const item of items) {
    const label = item.time ? dayLabel(item.time) : "Unknown date";
    if (!groups.length || groups[groups.length - 1].label !== label) groups.push({ label, items: [] });
    groups[groups.length - 1].items.push(item);
  }

  return (
    <div className={`tl ${compact ? "tl-compact" : ""}`}>
      <div className="tl-summary">
        {raised && (
          <span><Icon name="calendar" size={14} /> Raised {ago(raised)}</span>
        )}
        <span><Icon name="history" size={14} /> {items.length} {items.length === 1 ? "event" : "events"}</span>
        {raised && resolvedAt && resolvedAt >= raised && (
          <span className="tl-summary-good">
            <Icon name="checkCircle" size={14} /> Resolved in {duration(resolvedAt - raised)}
          </span>
        )}
      </div>

      {groups.map((group) => (
        <div className="tl-day" key={group.label}>
          <div className="tl-day-label">{group.label}</div>
          <ol className="tl-list">
            {group.items.map((item, index) => {
              const d = describe(item);
              const who = actorName(item.actor, currentUser);
              return (
                <li className="tl-item" key={item.id || `${group.label}-${index}`}>
                  <span className={`tl-icon tl-${d.tone}`}><Icon name={d.icon} size={15} /></span>
                  <div className="tl-body">
                    <div className="tl-top">
                      <strong className="tl-title">{d.title}</strong>
                      {item.time && (
                        <time className="tl-time" dateTime={item.time.toISOString()}
                              title={item.time.toLocaleString("en-IN")}>
                          {timeLabel(item.time)}
                        </time>
                      )}
                    </div>
                    <div className="tl-by">
                      <span className="tl-avatar">{who.charAt(0).toUpperCase()}</span>
                      {item.action === "acknowledged" ? `${who} clicked "Me too"` : `by ${who}`}
                    </div>
                    {d.change && (d.change[0] || d.change[1]) && (
                      <div className="tl-change">
                        <StatusPill status={d.change[0]} />
                        {d.change[0] && <Icon name="arrowRight" size={13} />}
                        <StatusPill status={d.change[1]} />
                      </div>
                    )}
                    {item.note && !d.hideNote && (
                      <div className={`tl-note ${d.noteLabel ? "tl-note-resolution" : ""}`}>
                        {d.noteLabel && <span>{d.noteLabel}</span>}
                        {item.note}
                      </div>
                    )}
                  </div>
                </li>
              );
            })}
          </ol>
        </div>
      ))}
    </div>
  );
}
