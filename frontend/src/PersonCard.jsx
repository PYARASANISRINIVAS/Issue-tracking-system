import { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { getPerson } from "./api";
import Icon from "./Icons";
import "./PersonCard.css";

/* A person's name that shows a small card with their work details on hover or
   keyboard focus: name, role, team, job title and office. Nothing sensitive. */

const cache = new Map();   // username -> Promise of details, shared across the page
const ROLE = { employee: "Employee", agent: "Department agent", manager: "Manager" };

function load(username) {
  if (!cache.has(username)) {
    cache.set(username, getPerson(username).catch((err) => { cache.delete(username); throw err; }));
  }
  return cache.get(username);
}

function initials(text) {
  return (text || "?").split(/[\s._-]+/).filter(Boolean).map((p) => p[0].toUpperCase()).slice(0, 2).join("");
}

export default function PersonCard({ username, label }) {
  const [open, setOpen] = useState(false);
  const [person, setPerson] = useState(null);
  const [error, setError] = useState("");
  const [pos, setPos] = useState(null);
  const anchor = useRef(null);
  const hideTimer = useRef(0);
  const id = useId();

  useEffect(() => () => clearTimeout(hideTimer.current), []);

  function show() {
    clearTimeout(hideTimer.current);
    const r = anchor.current.getBoundingClientRect();
    const width = 280;
    setPos({ top: r.bottom + 8, left: Math.max(12, Math.min(r.left, window.innerWidth - width - 12)) });
    setOpen(true);
    if (!person) {
      load(username).then((p) => { setPerson(p); setError(""); })
        .catch((err) => setError(err.message || "Could not load details."));
    }
  }
  const hideSoon = () => { hideTimer.current = setTimeout(() => setOpen(false), 150); };

  useEffect(() => {
    if (!open) return;
    const close = () => setOpen(false);
    const onKey = (e) => { if (e.key === "Escape") close(); };
    window.addEventListener("scroll", close, true);
    window.addEventListener("keydown", onKey);
    return () => { window.removeEventListener("scroll", close, true); window.removeEventListener("keydown", onKey); };
  }, [open]);

  const name = person?.full_name || username;
  const role = person ? (ROLE[person.role] || person.role) : "";
  const rows = person ? [
    ["briefcase", person.job_title],
    ["users", person.role === "agent" ? person.department && `${person.department} team` : person.team],
    ["mapPin", person.location],
  ].filter(([, v]) => v) : [];

  return (
    <>
      <button type="button" ref={anchor} className="pc-name" aria-describedby={open ? id : undefined}
        onMouseEnter={show} onMouseLeave={hideSoon} onFocus={show} onBlur={hideSoon}>
        {label || username}
      </button>
      {open && pos && createPortal(
        <div id={id} role="tooltip" className="pc-card" style={{ top: pos.top, left: pos.left }}
          onMouseEnter={() => clearTimeout(hideTimer.current)} onMouseLeave={hideSoon}>
          {error ? <p className="pc-error">{error}</p> : !person ? <p className="pc-loading">Loading…</p> : (
            <>
              <div className="pc-head">
                <span className="pc-avatar">{initials(name)}</span>
                <div>
                  <strong>{name}</strong>
                  <span>@{person.username}</span>
                </div>
              </div>
              <div className="pc-tags">
                <span className={`pc-role pc-role-${person.role}`}>{role}</span>
                {!person.active && <span className="pc-role pc-inactive">No longer active</span>}
              </div>
              {rows.length > 0 && (
                <ul className="pc-rows">
                  {rows.map(([icon, value]) => <li key={icon}><Icon name={icon} size={14} /> {value}</li>)}
                </ul>
              )}
            </>
          )}
        </div>,
        document.body,
      )}
    </>
  );
}
