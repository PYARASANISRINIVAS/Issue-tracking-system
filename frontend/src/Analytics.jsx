import { useCallback, useEffect, useMemo, useState } from "react";
import { getIssues, getIssueTimings } from "./api";
import { parseDbDate } from "./dates";
import { Insights } from "./AnalyticsExtras";
import Icon from "./Icons";
import Modal from "./Modal";
import { Link } from "react-router-dom";
import "./Analytics.css";

/* Analytics for agents and managers: a few numbers and charts over all issues they can see.
   Hover a bar, slice or month for its share; click it to see those issues in a pop-up. */

const STATUS_COLORS = {
  Open: "#f59e0b",
  Acknowledged: "#818cf8",
  Working: "#4f46e5",
  Reopened: "#ea580c",
  Resolved: "#16a34a",
  Closed: "#9ca3af",
  Withdrawn: "#e5e7eb",
};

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

function Card({ title, children }) {
  return (
    <section className="an-card">
      <h3>{title}</h3>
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

function StatusDonut({ data, onPick }) {
  const [hover, setHover] = useState(null);
  const entries = Object.entries(data).filter(([, v]) => v > 0);
  const total = entries.reduce((s, [, v]) => s + v, 0);
  if (!total) return <p className="an-empty">No data yet.</p>;
  let at = 0;
  const gradient = entries.map(([name, v]) => {
    const from = at;
    at += (v / total) * 100;
    const color = !hover || hover === name ? STATUS_COLORS[name] || "#9ca3af" : "#f3f4f6";
    return `${color} ${from}% ${at}%`;
  });
  const shown = hover ? data[hover] : total;
  return (
    <div className="an-donut-row">
      <div className="an-donut" style={{ background: `conic-gradient(${gradient.join(", ")})` }}
        role="img" aria-label="Issues by status">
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
              <span style={{ background: STATUS_COLORS[name] }} />{name}<strong>{v}</strong>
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
  const [issues, setIssues] = useState([]);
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
  const priorityCounts = useMemo(
    () => countBy(issues, "priority", "Medium", { Low: 0, Medium: 0, High: 0, Urgent: 0 }), [issues]);
  const departmentCounts = useMemo(() => countBy(issues, "department", "No department"), [issues]);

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
        <h1>Analytics</h1>
        <div className="an-switch" role="group" aria-label="View">
          <button type="button" aria-pressed={tab === "overview"} onClick={() => setTab("overview")}>Overview</button>
          <button type="button" aria-pressed={tab === "people"} onClick={() => setTab("people")}>People</button>
        </div>
        <span className="an-spacer" />
        <button type="button" className="an-refresh" onClick={load} title="Refresh" aria-label="Refresh">
          <Icon name="refresh" size={15} />
        </button>
      </header>

      <div className="an-stats">
        <Stat label="Total issues" value={total} onPick={() => show("All issues", () => true)} />
        <Stat label="Pending" value={pending}
          onPick={() => show("Pending issues", (i) => ["Open", "Acknowledged", "Working", "Reopened"].includes(i.status || "Open"))} />
        <Stat label="Resolved" value={resolved}
          onPick={() => show("Resolved issues", (i) => ["Resolved", "Closed"].includes(i.status))} />
        <Stat label="Resolved %" value={`${total ? Math.round((resolved / total) * 100) : 0}%`} />
      </div>

      {tab === "overview" ? (
        <>
          <div className="an-grid">
            <Card title="Issues per month">
              <Timeline issues={issues} onPick={(m) => show(`Raised in ${m.label}`, (i) => monthKey(i) === m.key)} />
            </Card>
            <Card title="By status">
              <StatusDonut data={statusCounts} onPick={(s) => show(`Status: ${s}`, (i) => (i.status || "Open") === s)} />
            </Card>
            <Card title="By department">
              <Bars data={departmentCounts} sort
                onPick={(d) => show(`Department: ${d}`, (i) => (i.department || "No department") === d)} />
            </Card>
            <Card title="By priority">
              <Bars data={priorityCounts} colors={PRIORITY_COLORS}
                onPick={(p) => show(`Priority: ${p}`, (i) => (i.priority || "Medium") === p)} />
            </Card>
          </div>
          <Insights issues={issues} timings={timings} now={now} />
        </>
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
