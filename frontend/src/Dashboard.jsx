import { useEffect, useMemo, useState, useCallback } from "react";
import { Link } from "react-router-dom";
import { getIssues, getUser } from "./api";
import Icon from "./Icons";
import { parseDbDate, ago } from "./dates";
import "./Dashboard.css";

/* Workspace overview for agents (their department's queue) and managers (everything). */

const STATUSES = [
  { label: "Open", color: "#f59e0b" },
  { label: "Reopened", color: "#ea580c" },
  { label: "Acknowledged", color: "#3b82f6" },
  { label: "Working", color: "#8b5cf6" },
  { label: "Resolved", color: "#16a34a" },
  { label: "Closed", color: "#64748b" },
  { label: "Withdrawn", color: "#e11d48" },
];
const PRIORITIES = [
  { label: "Urgent", color: "#e11d48" },
  { label: "High", color: "#f97316" },
  { label: "Medium", color: "#6b7280" },
  { label: "Low", color: "#d1d5db" },
];

const WAITING = ["Open", "Reopened"];
const IN_PROGRESS = ["Acknowledged", "Working"];
const DONE = ["Resolved", "Closed"];

const FILTERS = [
  { key: "all", label: "All", test: () => true },
  { key: "waiting", label: "Needs action", test: (i) => WAITING.includes(i.status) },
  { key: "progress", label: "In progress", test: (i) => IN_PROGRESS.includes(i.status) },
  { key: "done", label: "Resolved", test: (i) => DONE.includes(i.status) },
];

function cls(text) {
  return (text || "").toLowerCase().replace(/\s+/g, "-");
}

function greeting() {
  const h = new Date().getHours();
  return h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening";
}

function Breakdown({ items, total }) {
  return (
    <ul className="db-breakdown">
      {items.filter((i) => i.value).map((i) => (
        <li key={i.label} className={i.value ? "" : "db-zero"}>
          <span className="db-swatch" style={{ background: i.color }} />
          <span className="db-breakdown-label">{i.label}</span>
          <span className="db-track"><span style={{ width: `${total ? (i.value / total) * 100 : 0}%` }} /></span>
          <strong>{i.value}</strong>
        </li>
      ))}
    </ul>
  );
}

export default function Dashboard() {
  const [issues, setIssues] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [filter, setFilter] = useState("all");

  const user = getUser();
  const role = user?.role || "employee";
  const isAgent = role === "agent";

  const loadDashboard = useCallback(async () => {
    try {
      setLoading(true);
      setError("");
      const response = await getIssues();
      setIssues(Array.isArray(response) ? response : response?.issues || []);
    } catch (err) {
      setError(err?.message || "Unable to load the overview.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadDashboard();
  }, [loadDashboard]);

  const stats = useMemo(() => {
    const by = (list) => issues.filter((i) => list.includes(i.status)).length;
    const active = issues.filter((i) => [...WAITING, ...IN_PROGRESS].includes(i.status));
    return {
      total: issues.length,
      waiting: by(WAITING),
      progress: by(IN_PROGRESS),
      done: by(DONE),
      urgent: active.filter((i) => ["Urgent", "High"].includes(i.priority)).length,
      unassigned: active.filter((i) => !i.assigned_to).length,
      mine: active.filter((i) => i.assigned_to && i.assigned_to === user?.username).length,
      active: active.length,
    };
  }, [issues, user?.username]);

  const statusItems = useMemo(
    () => STATUSES.map((s) => ({ ...s, value: issues.filter((i) => (i.status || "Open") === s.label).length })),
    [issues]
  );

  // Agents see one department, so the second chart shows open work by priority instead.
  const sideItems = useMemo(() => {
    if (isAgent) {
      const open = issues.filter((i) => [...WAITING, ...IN_PROGRESS].includes(i.status));
      return PRIORITIES.map((p) => ({ ...p, value: open.filter((i) => (i.priority || "Medium") === p.label).length }));
    }
    const counts = {};
    issues.forEach((i) => { counts[i.department || "Unassigned"] = (counts[i.department || "Unassigned"] || 0) + 1; });
    return Object.entries(counts).sort((a, b) => b[1] - a[1])
      .map(([label, value]) => ({ label, value, color: "#cbd5e1" }));
  }, [issues, isAgent]);
  const sideTotal = sideItems.reduce((s, i) => s + i.value, 0);

  const recent = useMemo(() => {
    const test = FILTERS.find((f) => f.key === filter).test;
    return issues
      .filter(test)
      .sort((a, b) => (parseDbDate(b.created_at)?.getTime() ?? b.id) - (parseDbDate(a.created_at)?.getTime() ?? a.id))
      .slice(0, 6);
  }, [issues, filter]);

  const resolvedRate = stats.total ? Math.round((stats.done / stats.total) * 100) : 0;

  if (loading && issues.length === 0) {
    return (
      <div className="db-loading">
        <div className="db-spinner" />
        Loading your overview…
      </div>
    );
  }

  return (
    <div className="db-page">
      {/* Greeting */}
      <header className="db-hero">
        <h1>{greeting()}, {user?.username || "there"}</h1>
        <button type="button" className="db-btn-ghost" onClick={loadDashboard} disabled={loading}>
          <Icon name="refresh" size={14} /> {loading ? "Refreshing…" : "Refresh"}
        </button>
      </header>

      {error && (
        <div className="db-error" role="alert">
          <Icon name="alert" size={16} /> <span>{error}</span>
          <button type="button" onClick={loadDashboard}>Try again</button>
        </div>
      )}

      {/* Key numbers */}
      <section className="db-kpis">
        {/* Status counts live in the chart below; these are the action numbers. */}
        <div className="db-kpi">
          <span>Waiting for action</span><strong>{stats.waiting}</strong>
        </div>
        <div className="db-kpi">
          <span>Urgent or high</span><strong className={stats.urgent ? "db-hot" : ""}>{stats.urgent}</strong>
        </div>
        <div className="db-kpi">
          <span>Not assigned</span><strong>{stats.unassigned}</strong>
        </div>
        <div className="db-kpi">
          {isAgent
            ? <><span>Assigned to you</span><strong>{stats.mine}</strong></>
            : <><span>Resolved</span><strong>{resolvedRate}%</strong></>}
        </div>
      </section>

      {/* Breakdowns */}
      <div className="db-grid">
        <section className="db-card">
          <div className="db-card-head">
            <h2>Issues by status</h2>
            <span className="db-count">{stats.total}</span>
          </div>
          {stats.total ? <Breakdown items={statusItems} total={stats.total} /> : <div className="db-empty">No issues yet.</div>}
        </section>

        <section className="db-card">
          <div className="db-card-head">
            <h2>{isAgent ? "Open work by priority" : "Issues by department"}</h2>
            <span className="db-count">{sideTotal}</span>
          </div>
          {sideTotal ? <Breakdown items={sideItems} total={sideTotal} />
            : <div className="db-empty">{isAgent ? "Nothing open. Nice work!" : "No issues yet."}</div>}
        </section>
      </div>

      {/* Recent issues */}
      <section className="db-card db-recent">
        <div className="db-card-head">
          <h2>Recent issues</h2>
          <Link to="/issues" className="db-link">View all <Icon name="arrowRight" size={14} /></Link>
        </div>

        <div className="db-tabs" role="tablist">
          {FILTERS.map((f) => (
            <button key={f.key} type="button" role="tab" aria-selected={filter === f.key}
              className={filter === f.key ? "active" : ""} onClick={() => setFilter(f.key)}>
              {f.label}<span>{issues.filter(f.test).length}</span>
            </button>
          ))}
        </div>

        {recent.length === 0 ? (
          <div className="db-empty">No issues here.</div>
        ) : (
          <ul className="db-recent-list">
            {recent.map((issue) => {
              const raised = parseDbDate(issue.created_at);
              return (
                <li key={issue.id}>
                  <Link to={`/issues/${issue.id}`} className="db-row">
                    <div className="db-row-main">
                      <strong>{issue.title}</strong>
                      <span className="db-row-meta">
                        <span className="db-id">#{issue.id}</span>
                        {/* an agent's list is all one department, so show only the category */}
                        <span>{[!isAgent && (issue.department || "No department"), issue.category].filter(Boolean).join(" · ")}</span>
                        <span>by {issue.raised_by || "Unknown"}{raised ? ` · ${ago(raised)}` : ""}</span>
                      </span>
                    </div>
                    <div className="db-row-side">
                      <span className={`db-assignee ${issue.assigned_to ? "" : "db-unassigned"}`}>
                        {issue.assigned_to || "Unassigned"}
                      </span>
                      <span className={`db-prio-pill db-prio-pill-${cls(issue.priority || "Medium")}`}>
                        {issue.priority || "Medium"}
                      </span>
                      <span className={`db-status db-status-${cls(issue.status || "Open")}`}>{issue.status || "Open"}</span>
                    </div>
                  </Link>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}
