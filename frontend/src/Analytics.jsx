import { useCallback, useEffect, useMemo, useState } from "react";
import { getIssues, getIssueTimings, getUser } from "./api";
import { parseDbDate } from "./dates";
import { Insights } from "./AnalyticsExtras";
import Icon from "./Icons";
import Modal from "./Modal";
import { Link } from "react-router-dom";
import SlaReport from "./SlaReport";
import "./Analytics.css";

/* Analytics. Managers (the heads) see the whole company: every department and every agent.
   An agent sees "My analytics": only the issues assigned to them, plus how many are waiting
   unassigned in their department. Hover a bar, slice or month for its share; click it to see
   those issues in a pop-up. */

const SLA_LABELS = { on_track: "On track", due_soon: "Due soon", overdue: "Overdue", met: "Met", met_late: "Missed" };
const SLA_COLORS = { "On track": "#16a34a", "Due soon": "#f59e0b", Overdue: "#dc2626", Met: "#15803d", Missed: "#b91c1c" };

/* The SLA clock that matters for an issue now: the response while nobody has acted, then the fix. */
function slaOf(issue) {
  const s = issue.sla;
  if (!s) return null;
  const running = ["on_track", "due_soon", "overdue"];
  const c = running.includes(s.response.status) ? s.response : s.resolve;
  return SLA_LABELS[c.status] || null;
}

const STATUS_COLORS = {
  Open: "#f59e0b",
  Acknowledged: "#818cf8",
  Working: "#4f46e5",
  Reopened: "#ea580c",
  Resolved: "#16a34a",
  Closed: "#9ca3af",
  Withdrawn: "#e5e7eb",
};

// Sub-category slices: distinct colours, the 7 biggest, the rest together as "Others".
const SLICE_COLORS = ["#4f46e5", "#0ea5e9", "#16a34a", "#f59e0b", "#ec4899", "#8b5cf6", "#14b8a6"];
const OTHERS = "Others";
// Departments without sub-categories use the category, so every issue has a slice.
const subOf = (i) => i.sub_category || i.category || "Not set";

function topSlices(counts, n = 7) {
  const sorted = Object.entries(counts).sort((a, b) => b[1] - a[1]);
  const out = Object.fromEntries(sorted.slice(0, n));
  const rest = sorted.slice(n).reduce((s, [, v]) => s + v, 0);
  if (rest) out[OTHERS] = rest;
  return out;
}

const PRIORITY_COLORS = { Low: "#d1d5db", Medium: "#818cf8", High: "#f59e0b", Urgent: "#dc2626" };

const pct = (v, total) => (total ? Math.round((v / total) * 100) : 0);

function monthKey(issue) {
  const d = parseDbDate(issue.created_at);
  return d ? `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}` : null;
}

function countBy(issues, key, fallback, start = {}) {
  const out = { ...start };
  issues.forEach((i) => { const k = i[key] || fallback; out[k] = (out[k] || 0) + 1; });
  return out;
}

function Stat({ label, value, onPick }) {
  const Tag = onPick ? "button" : "div";
  return (
    <Tag type={onPick ? "button" : undefined} className={`an-stat ${onPick ? "an-pickable" : ""}`} onClick={onPick}>
      <span>{label}</span>
      <strong>{value}</strong>
    </Tag>
  );
}

function Card({ title, action, children }) {
  return (
    <section className="an-card">
      {action ? <div className="an-card-head"><h3>{title}</h3>{action}</div> : <h3>{title}</h3>}
      {children}
    </section>
  );
}

function Bars({ data, colors, sort = false, onPick }) {
  const entries = Object.entries(data).filter(([, v]) => v > 0);
  if (sort) entries.sort((a, b) => b[1] - a[1]);
  const max = Math.max(1, ...entries.map(([, v]) => v));
  const total = entries.reduce((s, [, v]) => s + v, 0);
  if (!entries.length) return <p className="an-empty">No data yet.</p>;
  return (
    <ul className="an-bars">
      {entries.map(([name, value]) => (
        <li key={name}>
          <button type="button" className="an-bar-row" onClick={() => onPick(name)}
            title={`${name}: ${value} of ${total} issues. Click to see them.`}>
            <span className="an-bar-name">{name}</span>
            <span className="an-bar-track">
              <span style={{ width: `${(value / max) * 100}%`, background: colors?.[name] || "#4f46e5" }} />
            </span>
            <strong>{value}</strong>
            <span className="an-share">{pct(value, total)}%</span>
          </button>
        </li>
      ))}
    </ul>
  );
}

function Timeline({ issues, onPick }) {
  const months = useMemo(() => {
    const grouped = {};
    issues.forEach((issue) => {
      const key = monthKey(issue);
      if (key) grouped[key] = (grouped[key] || 0) + 1;
    });
    return Object.entries(grouped).sort(([a], [b]) => a.localeCompare(b)).slice(-6).map(([key, count]) => {
      const [y, m] = key.split("-");
      return { key, label: new Date(+y, +m - 1, 1).toLocaleDateString("en-IN", { month: "short", year: "2-digit" }), count };
    });
  }, [issues]);

  const max = Math.max(1, ...months.map((m) => m.count));
  if (!months.length) return <p className="an-empty">No data yet.</p>;
  return (
    <div className="an-columns">
      {months.map((m) => (
        <button type="button" key={m.key} className="an-col" onClick={() => onPick(m)}
          title={`${m.label}: ${m.count} issues. Click to see them.`}>
          <span className="an-col-area">
            <span className="an-col-bar" style={{ height: `${(m.count / max) * 100}%` }}>
              <em>{m.count}</em>
            </span>
          </span>
          <small>{m.label}</small>
        </button>
      ))}
    </div>
  );
}

function StatusDonut({ data, onPick, colors = STATUS_COLORS, label = "Issues by status" }) {
  const [hover, setHover] = useState(null);
  const colorOf = (name) => (typeof colors === "function" ? colors(name) : colors[name]) || "#9ca3af";
  const entries = Object.entries(data).filter(([, v]) => v > 0);
  const total = entries.reduce((s, [, v]) => s + v, 0);
  if (!total) return <p className="an-empty">No data yet.</p>;
  let at = 0;
  const gradient = entries.map(([name, v]) => {
    const from = at;
    at += (v / total) * 100;
    const color = !hover || hover === name ? colorOf(name) : "#f3f4f6";
    return `${color} ${from}% ${at}%`;
  });
  const shown = hover ? data[hover] : total;
  return (
    <div className="an-donut-row">
      <div className="an-donut" style={{ background: `conic-gradient(${gradient.join(", ")})` }}
        role="img" aria-label={label}>
        <div>
          <strong>{shown}</strong>
          <span>{hover ? `${hover} · ${pct(shown, total)}%` : "issues"}</span>
        </div>
      </div>
      <ul className="an-legend" onMouseLeave={() => setHover(null)}>
        {entries.map(([name, v]) => (
          <li key={name}>
            <button type="button" className={hover === name ? "on" : ""} onMouseEnter={() => setHover(name)}
              onFocus={() => setHover(name)} onBlur={() => setHover(null)} onClick={() => onPick(name)}>
              <span style={{ background: colorOf(name) }} />{name}<strong>{v}</strong>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

function People({ issues }) {
  const [type, setType] = useState("employee");
  const rows = useMemo(() => {
    const map = {};
    issues.forEach((issue) => {
      const name = type === "employee" ? issue.raised_by : issue.assigned_to;
      if (!name) return;
      const r = (map[name] ||= { name, total: 0, resolved: 0, pending: 0, reopened: 0 });
      r.total += 1;
      if (["Resolved", "Closed"].includes(issue.status)) r.resolved += 1;
      else if (issue.status !== "Withdrawn") r.pending += 1;
      if (issue.status === "Reopened") r.reopened += 1;
    });
    return Object.values(map).sort((a, b) => b.total - a.total);
  }, [issues, type]);

  return (
    <section className="an-card">
      <div className="an-card-head">
        <h3>{type === "employee" ? "Issues by who raised them" : "Issues by assigned agent"}</h3>
        <div className="an-switch" role="group" aria-label="Group by">
          <button type="button" aria-pressed={type === "employee"} onClick={() => setType("employee")}>Employees</button>
          <button type="button" aria-pressed={type === "agent"} onClick={() => setType("agent")}>Agents</button>
        </div>
      </div>
      {rows.length === 0 ? (
        <p className="an-empty">{type === "agent" ? "No issues are assigned yet." : "No data yet."}</p>
      ) : (
        <table className="an-table">
          <thead>
            <tr><th>Name</th><th>Total</th><th>Resolved</th><th>Pending</th><th>Reopened</th><th>Resolved %</th></tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.name}>
                <td>{r.name}</td>
                <td>{r.total}</td>
                <td>{r.resolved}</td>
                <td>{r.pending}</td>
                <td>{r.reopened}</td>
                <td>{Math.round((r.resolved / Math.max(r.total, 1)) * 100)}%</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}

export default function Analytics() {
  const me = getUser();
  const isManager = me?.role === "manager";
  const [allIssues, setIssues] = useState([]);
  // Agents: only their own issues count. Unassigned ones in their department are shown apart.
  const issues = useMemo(
    () => (isManager ? allIssues : allIssues.filter((i) => i.assigned_to === me?.username)),
    [allIssues, isManager, me?.username]);
  const waiting = isManager ? 0 : allIssues.filter((i) => !i.assigned_to).length;
  const [timings, setTimings] = useState({});
  const [now, setNow] = useState(() => Date.now());
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [tab, setTab] = useState("overview");
  const [drill, setDrill] = useState(null);   // { title, issues } shown in a pop-up
  const closeDrill = useCallback(() => setDrill(null), []);
  const show = (title, test) => setDrill({ title, issues: issues.filter(test) });

  const load = useCallback(async () => {
    try {
      setLoading(true);
      setError("");
      const [response, timingRows] = await Promise.all([
        getIssues(),
        getIssueTimings().catch(() => []),   // insights still work without it, just emptier
      ]);
      setIssues(Array.isArray(response) ? response : response?.issues || []);
      setTimings(Object.fromEntries((timingRows || []).map((t) => [t.id, t])));
      setNow(Date.now());
    } catch (err) {
      setError(err?.message || "Unable to load analytics.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const statusCounts = useMemo(() => countBy(issues, "status", "Open"), [issues]);
  const subCounts = useMemo(() => {
    const all = {};
    issues.forEach((i) => { const k = subOf(i); all[k] = (all[k] || 0) + 1; });
    return topSlices(all);
  }, [issues]);
  const subColor = useMemo(() => {
    const names = Object.keys(subCounts).filter((k) => k !== OTHERS);
    return (name) => (name === OTHERS ? "#cbd5e1" : SLICE_COLORS[names.indexOf(name) % SLICE_COLORS.length]);
  }, [subCounts]);
  const [pieBy, setPieBy] = useState("status");
  const priorityCounts = useMemo(
    () => countBy(issues, "priority", "Medium", { Low: 0, Medium: 0, High: 0, Urgent: 0 }), [issues]);
  const departmentCounts = useMemo(() => countBy(issues, "department", "No department"), [issues]);
  const slaCounts = useMemo(() => {
    const out = {};
    issues.forEach((i) => { const k = slaOf(i); if (k) out[k] = (out[k] || 0) + 1; });
    return out;
  }, [issues]);
  const slaMet = (slaCounts.Met || 0), slaDone = slaMet + (slaCounts.Missed || 0) + (slaCounts.Overdue || 0);

  const total = issues.length;
  const resolved = (statusCounts.Resolved || 0) + (statusCounts.Closed || 0);
  const pending = ["Open", "Acknowledged", "Working", "Reopened"].reduce((s, k) => s + (statusCounts[k] || 0), 0);

  if (loading) {
    return <div className="analytics-loading"><div className="analytics-spinner" /> Loading analytics…</div>;
  }

  if (error) {
    return (
      <div className="analytics-error">
        <h2>Analytics unavailable</h2>
        <p>{error}</p>
        <button onClick={load}>Try again</button>
      </div>
    );
  }

  return (
    <div className="an-page">
      <header className="an-head">
        <div>
          <h1>{isManager ? "Company analytics" : "My analytics"}</h1>
          <p className="an-sub">
            {isManager ? "All departments and all agents."
              : `${me?.department || "Your department"} · the issues assigned to you.`}
          </p>
        </div>
        {isManager && (
          <div className="an-switch" role="group" aria-label="View">
            <button type="button" aria-pressed={tab === "overview"} onClick={() => setTab("overview")}>Overview</button>
            <button type="button" aria-pressed={tab === "people"} onClick={() => setTab("people")}>People</button>
            <button type="button" aria-pressed={tab === "sla"} onClick={() => setTab("sla")}>SLA</button>
          </div>
        )}
        <span className="an-spacer" />
        <button type="button" className="an-refresh" onClick={load}>
          <Icon name="refresh" size={15} /> Refresh
        </button>
      </header>

      <div className="an-stats">
        <Stat label={isManager ? "Total issues" : "Assigned to me"} value={total} onPick={() => show(isManager ? "All issues" : "Assigned to me", () => true)} />
        <Stat label="Pending" value={pending}
          onPick={() => show("Pending issues", (i) => ["Open", "Acknowledged", "Working", "Reopened"].includes(i.status || "Open"))} />
        <Stat label="Resolved" value={resolved}
          onPick={() => show("Resolved issues", (i) => ["Resolved", "Closed"].includes(i.status))} />
        <Stat label="Resolved %" value={`${total ? Math.round((resolved / total) * 100) : 0}%`} />
        <Stat label="SLA met" value={slaDone ? `${Math.round((slaMet / slaDone) * 100)}%` : "-"}
          onPick={() => show("SLA overdue or missed", (i) => ["Overdue", "Missed"].includes(slaOf(i)))} />
        {!isManager && (
          <Stat label={`Waiting in ${me?.department || "queue"}`} value={waiting}
            onPick={() => setDrill({ title: "Unassigned, waiting for an agent", issues: allIssues.filter((i) => !i.assigned_to) })} />
        )}
      </div>

      {tab === "overview" || !isManager ? (
        <>
          <div className="an-grid">
            <Card title="Issues per month">
              <Timeline issues={issues} onPick={(m) => show(`Raised in ${m.label}`, (i) => monthKey(i) === m.key)} />
            </Card>
            <Card title={pieBy === "status" ? "By status" : "By sub-category"} action={
              <div className="an-switch" role="tablist" aria-label="Show the pie chart by">
                {[["status", "Status"], ["sub", "Sub-category"]].map(([k, l]) => (
                  <button key={k} type="button" role="tab" aria-selected={pieBy === k}
                    className={pieBy === k ? "on" : ""} onClick={() => setPieBy(k)}>{l}</button>
                ))}
              </div>}>
              {pieBy === "status" ? (
                <StatusDonut data={statusCounts} onPick={(s) => show(`Status: ${s}`, (i) => (i.status || "Open") === s)} />
              ) : (
                <StatusDonut key="sub" data={subCounts} colors={subColor} label="Issues by sub-category"
                  onPick={(s) => {
                    const top = Object.keys(subCounts).filter((k) => k !== OTHERS);
                    show(s === OTHERS ? "Other sub-categories" : `Sub-category: ${s}`,
                      (i) => (s === OTHERS ? !top.includes(subOf(i)) : subOf(i) === s));
                  }} />
              )}
            </Card>
            {isManager ? (
              <Card title="By department">
                <Bars data={departmentCounts} sort
                  onPick={(d) => show(`Department: ${d}`, (i) => (i.department || "No department") === d)} />
              </Card>
            ) : (
              <Card title="SLA (deadlines)">
                <Bars data={slaCounts} colors={SLA_COLORS}
                  onPick={(s) => show(`SLA: ${s}`, (i) => slaOf(i) === s)} />
              </Card>
            )}
            <Card title="By priority">
              <Bars data={priorityCounts} colors={PRIORITY_COLORS}
                onPick={(p) => show(`Priority: ${p}`, (i) => (i.priority || "Medium") === p)} />
            </Card>
            {isManager && (
              <Card title="SLA (deadlines)">
                <Bars data={slaCounts} colors={SLA_COLORS}
                  onPick={(s) => show(`SLA: ${s}`, (i) => slaOf(i) === s)} />
              </Card>
            )}
          </div>
          <Insights issues={issues} timings={timings} now={now} />
        </>
      ) : tab === "sla" ? (
        <SlaReport />
      ) : (
        <People issues={issues} />
      )}

      {drill && (
        <Modal title={`${drill.title} (${drill.issues.length})`} onClose={closeDrill}>
          {drill.issues.length === 0 ? (
            <p className="an-empty">No issues.</p>
          ) : (
            <ul className="an-drill">
              {drill.issues.map((i) => (
                <li key={i.id}>
                  <Link to={`/issues/${i.id}`}>
                    <span className="an-drill-id">#{i.id}</span>
                    <span className="an-drill-title">{i.title}</span>
                    <span className="an-drill-meta">{i.priority} · {i.status}</span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Modal>
      )}
    </div>
  );
}
