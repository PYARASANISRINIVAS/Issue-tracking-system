import { useEffect, useState } from "react";
import { utcToLocal } from "./time";
import "./SlaBadge.css";

/* "3h 20m" from milliseconds. */
function span(ms) {
  const m = Math.max(1, Math.round(Math.abs(ms) / 60000));
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h${m % 60 ? ` ${m % 60}m` : ""}`;
  const d = Math.floor(h / 24);
  return `${d}d${h % 24 ? ` ${h % 24}h` : ""}`;
}

const toDate = (utc) => new Date(utc.replace(" ", "T") + "Z");

/* The current time, refreshed every 30 seconds so "due in" counts down on screen. */
function useNow() {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30000);
    return () => clearInterval(t);
  }, []);
  return now;
}

/* The SLA of one issue as a small coloured badge. It shows the clock that matters now:
   the first response while nobody has acted, then the fix. `full` adds the fix due time (issue page). */
export default function SlaBadge({ sla, full = false }) {
  const now = useNow();
  if (!sla) return null;
  const { response, resolve } = sla;
  const running = (c) => ["on_track", "due_soon", "overdue"].includes(c.status);
  const clock = running(response) ? ["Response", response] : ["Fix", resolve];
  const [name, c] = clock;
  const left = toDate(c.due_at) - now;

  let tone, text;
  if (c.status === "overdue") { tone = "red"; text = `${name} overdue ${span(left)}`; }
  else if (c.status === "due_soon") { tone = "amber"; text = `${name} due in ${span(left)}`; }
  else if (c.status === "on_track") { tone = "green"; text = `${name} due in ${span(left)}`; }
  else if (c.status === "met") { tone = "green"; text = "SLA met"; }
  else if (c.status === "met_late") { tone = "red"; text = "SLA missed"; }
  else { tone = "grey"; text = "SLA stopped"; }

  const line = (label, x) => {
    const words = { met: "met", met_late: "met late", on_track: "on track", due_soon: "due soon",
                    overdue: "overdue", stopped: "stopped" };
    return `${label}: ${words[x.status]} (due ${utcToLocal(x.due_at)})`;
  };
  const title = `${line("First response", response)}\n${line("Fix", resolve)}`;

  return (
    <span className={`sla-badge sla-${tone}`} title={title}>
      <span className="sla-dot" />{text}
      {full && <span className="sla-sub"> · fix due {utcToLocal(resolve.due_at)}</span>}
    </span>
  );
}
