import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useNavigate } from "react-router-dom";
import { getNotifications, markNotificationsRead } from "./api";
import Icon from "./Icons";
import "./NotificationBell.css";

const POLL_MS = 30000;

const ACTION_ICON = {
  raised: "flag",
  status_changed: "checkCircle",
  reopened: "history",
  withdrawn: "x",
  confirmed_closed: "checkCircle",
  routed: "arrowRight",
  assigned: "user",
};

// SQLite stores UTC as "YYYY-MM-DD HH:MM:SS".
function timeAgo(value) {
  const then = new Date(String(value).replace(" ", "T") + "Z").getTime();
  const mins = Math.max(0, Math.round((Date.now() - then) / 60000));
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins} min ago`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `${hours} h ago`;
  const days = Math.round(hours / 24);
  return days < 7 ? `${days} d ago` : new Date(then).toLocaleDateString();
}

/* The sidebar bell: unread count, and a list of recent changes to the user's issues. */
export default function NotificationBell() {
  const navigate = useNavigate();
  const [data, setData] = useState({ unread: 0, items: [] });
  const [open, setOpen] = useState(false);
  const [error, setError] = useState("");
  const buttonRef = useRef(null);
  const panelRef = useRef(null);

  const load = useCallback(async () => {
    try {
      setData(await getNotifications());
      setError("");
    } catch (err) {
      setError(err.message || "Could not load notifications.");
    }
  }, []);

  // Check now, every 30 s while the tab is visible, and when the user comes back to it.
  useEffect(() => {
    load();
    const timer = setInterval(() => { if (!document.hidden) load(); }, POLL_MS);
    const onVisible = () => { if (!document.hidden) load(); };
    document.addEventListener("visibilitychange", onVisible);
    return () => { clearInterval(timer); document.removeEventListener("visibilitychange", onVisible); };
  }, [load]);

  // Close on Escape or a click outside.
  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => { if (e.key === "Escape") { setOpen(false); buttonRef.current?.focus(); } };
    const onDown = (e) => {
      if (!panelRef.current?.contains(e.target) && !buttonRef.current?.contains(e.target)) setOpen(false);
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("mousedown", onDown);
    return () => { document.removeEventListener("keydown", onKey); document.removeEventListener("mousedown", onDown); };
  }, [open]);

  function toggle() {
    if (!open) load();
    setOpen((o) => !o);
  }

  async function openItem(item) {
    setOpen(false);
    if (!item.read_at) {
      setData((d) => ({
        unread: Math.max(0, d.unread - 1),
        items: d.items.map((n) => (n.id === item.id ? { ...n, read_at: "now" } : n)),
      }));
      markNotificationsRead([item.id]).catch(() => {});
    }
    navigate(item.alert_id ? "/alerts" : item.action === "common_issue" ? "/common"
      : `/issues/${item.issue_id}${item.action === "commented" ? "?chat=1" : ""}`);
  }

  async function markAll() {
    setData((d) => ({ unread: 0, items: d.items.map((n) => ({ ...n, read_at: n.read_at || "now" })) }));
    try {
      await markNotificationsRead();
    } catch {
      load();
    }
  }

  const badge = data.unread > 9 ? "9+" : data.unread;

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        className={`nb-bell ${data.unread ? "has-unread" : ""}`}
        onClick={toggle}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={data.unread ? `Notifications, ${data.unread} unread` : "Notifications"}
        title="Notifications"
      >
        <Icon name="bell" size={18} />
        {data.unread > 0 && <span className="nb-badge" aria-hidden="true">{badge}</span>}
      </button>

      {open && createPortal(
        <div ref={panelRef} className="nb-panel" role="dialog" aria-label="Notifications">
          <header className="nb-head">
            <strong>Notifications</strong>
            {data.unread > 0 && (
              <button type="button" className="nb-mark" onClick={markAll}>Mark all read</button>
            )}
          </header>

          {error && <p className="nb-error">{error}</p>}

          {data.items.length === 0 ? (
            <div className="nb-empty">
              <Icon name="bell" size={22} />
              <p>No notifications yet.</p>
              <span>You'll hear here when one of your issues changes.</span>
            </div>
          ) : (
            <ul className="nb-list">
              {data.items.map((n) => (
                <li key={n.id}>
                  <button type="button" className={`nb-item ${n.read_at ? "" : "unread"}`} onClick={() => openItem(n)}>
                    <span className={`nb-icon nb-${n.action}`}>
                      <Icon name={ACTION_ICON[n.action] || "info"} size={15} />
                    </span>
                    <span className="nb-text">
                      <span className="nb-msg">{n.message}</span>
                      <span className="nb-time">{timeAgo(n.created_at)}</span>
                    </span>
                    {!n.read_at && <span className="nb-dot" aria-label="Unread" />}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>,
        document.body
      )}
    </>
  );
}
