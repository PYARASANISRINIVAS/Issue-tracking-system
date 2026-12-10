import { useState } from "react";
import Icon from "./Icons";
import { useNavigate } from "react-router-dom";
import { describe, actorName } from "./timelineText";
import { parseDbDate, ago, formatDateTime, formatShort } from "./dates";
import "./IssueHistory.css";

/* The History card under the issue overview: what happened to this issue as a row
   of icons, oldest first; hovering (or focusing) an icon shows who, when and any note.
   PastIssues (the requester's earlier issues) is shown in a pop-up by AgentInsights. */

// Notes worth showing; the rest ("Issue submitted", "Issue acknowledged") only repeat the line.
const USEFUL_NOTE = new Set(["Resolved", "reopened", "withdrawn", "routed", "auto_routed", "priority_raised"]);

export function PastIssues({ requester, affected }) {
  const navigate = useNavigate();
  const [all, setAll] = useState(false);
  const list = requester.recent_issues || [];
  const shown = all ? list : list.slice(0, 3);

  return (
    <div className="ih-block">
      <div className="ih-block-head">
        <h3>Past issues of {requester.username}</h3>
        <span className="ih-dim">
          {requester.issues_total} raised · {requester.issues_open} open · {requester.issues_resolved} resolved
        </span>
      </div>
      {affected.length > 0 && <p className="ih-dim ih-affected">Also affected: {affected.join(", ")}</p>}
      {list.length === 0 ? (
        <p className="ih-dim">No earlier issues.</p>
      ) : (
        <ul className="ih-list">
          {shown.map((i) => (
            <li key={i.id}>
              <button type="button" className="ih-past" onClick={() => navigate(`/issues/${i.id}`)}>
                <span className="ih-id">#{i.id}</span>
                <span className="ih-text">{i.title}</span>
                <span className={`ih-status ih-s-${(i.status || "").toLowerCase()}`}>{i.status}</span>
                <span className="ih-when">{formatShort(i.created_at)}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {list.length > 3 && (
        <button type="button" className="ih-more" onClick={() => setAll((v) => !v)}>
          {all ? "Show less" : `Show all ${list.length}`}
        </button>
      )}
    </div>
  );
}

// One or two words under each icon; the full story is in the hover card.
function shortLabel(item) {
  switch (item.action) {
    case "raised": return "Raised";
    case "auto_routed": return "Auto-sent";
    case "status_changed": return item.to_status === "Working" ? "Working" : item.to_status;
    case "confirmed_closed": return "Closed";
    case "routed": return "Moved";
    case "assigned": return "Assigned";
    case "acknowledged": return "Me too";
    case "priority_raised": return "Priority up";
    case "reopened": return "Reopened";
    case "withdrawn": return "Withdrawn";
    default: return (item.action || "Update").replace(/_/g, " ");
  }
}

function ChatButton({ intake, onShowChat }) {
  if (!intake) return null;
  if (intake.via === "form") {
    return <span className="ih-source"><Icon name="form" size={15} /> Raised with the form</span>;
  }
  const tried = intake.actions_taken?.length || 0;
  return (
    <button type="button" className="ih-chat-btn" onClick={onShowChat}>
      <span className="ih-chat-icon"><Icon name="chat" size={16} /></span>
      <span>View assistant chat{tried ? <em> · {tried} tried</em> : null}</span>
      <span className="ih-chat-arrow"><Icon name="arrowRight" size={15} /></span>
    </button>
  );
}

function Events({ activity, currentUser, intake, onShowChat }) {
  const items = (activity || [])
    .map((item) => ({ ...item, time: parseDbDate(item.created_at) }))
    .sort((a, b) => (a.time?.getTime() || 0) - (b.time?.getTime() || 0) || (a.id || 0) - (b.id || 0));

  return (
    <>
      <div className="ih-block-head">
        <h2 className="ih-title">History</h2>
        <ChatButton intake={intake} onShowChat={onShowChat} />
      </div>
      {items.length === 0 ? (
        <p className="ih-dim">Nothing yet.</p>
      ) : (
        <ol className="ih-trail" aria-label="What happened, oldest first">
          {items.map((item, index) => {
            const d = describe(item);
            const who = actorName(item.actor, currentUser);
            const title = item.action === "acknowledged" ? `${who} is affected too` : d.title;
            const note = item.note && !d.hideNote && USEFUL_NOTE.has(item.action === "status_changed" ? item.to_status : item.action)
              ? item.note : null;
            return (
              <li key={item.id || index} className={`ih-step ih-${d.tone}`} tabIndex={0}>
                <span className="ih-step-icon"><Icon name={d.icon} size={17} /></span>
                <span className="ih-step-label">{shortLabel(item)}</span>
                {item.time && <span className="ih-step-time">{ago(item.time)}</span>}
                <span className="ih-tip" role="tooltip">
                  <strong>{title}</strong>
                  {item.action !== "acknowledged" && <span>by {who}</span>}
                  {item.time && <span>{formatDateTime(item.time)}</span>}
                  {note && <em>{note}</em>}
                </span>
              </li>
            );
          })}
        </ol>
      )}
    </>
  );
}
export default function IssueHistory({ activity, currentUser, context, onShowChat }) {
  return (
    <section className="ih-card ih-card-trail" aria-label="History">
      <Events activity={activity} currentUser={currentUser} intake={context?.intake} onShowChat={onShowChat} />
    </section>
  );
}
