import { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { getIssues, getUser } from "./api";
import Icon from "./Icons";
import { ago, parseDbDate } from "./dates";
import "./MyReports.css";
import "./AllIssues.css";

/* The employee's own reports as one full-width list, styled like All Issues.
   Opening a report goes to its issue page, which has everything: details,
   withdraw / reopen / accept resolution, comments and history. */

const STATUSES = ["Open", "Acknowledged", "Working", "Resolved", "Closed", "Reopened", "Withdrawn"];
const PRIORITIES = ["Urgent", "High", "Medium", "Low"];

function normalizeList(response) {
  if (Array.isArray(response)) return response;
  if (Array.isArray(response?.issues)) return response.issues;
  return [];
}

export default function MyReports() {
  const user = getUser();

  const [issues, setIssues] = useState([]);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("All");
  const [priorityFilter, setPriorityFilter] = useState("All");
  const [sortOrder, setSortOrder] = useState("newest");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const loadReports = useCallback(async () => {
    try {
      setLoading(true);
      setError("");
      const all = normalizeList(await getIssues());
      // UI filtering only. The backend already returns only the employee's own issues.
      setIssues(all.filter((issue) => issue.raised_by === user?.username));
    } catch (err) {
      setError(err.message || "Unable to load your reports.");
    } finally {
      setLoading(false);
    }
  }, [user?.username]);

  useEffect(() => {
    loadReports();
  }, [loadReports]);

  const filtered = useMemo(() => {
    const query = search.trim().toLowerCase();
    return issues
      .filter((issue) =>
        (!query ||
          String(issue.id).includes(query) ||
          issue.title?.toLowerCase().includes(query) ||
          issue.description?.toLowerCase().includes(query) ||
          issue.department?.toLowerCase().includes(query)) &&
        (statusFilter === "All" || issue.status === statusFilter) &&
        (priorityFilter === "All" || issue.priority === priorityFilter))
      .sort((a, b) => {
        const diff = new Date(b.created_at || 0) - new Date(a.created_at || 0);
        return sortOrder === "oldest" ? -diff : diff;
      });
  }, [issues, search, statusFilter, priorityFilter, sortOrder]);

  const count = (...statuses) => issues.filter((i) => statuses.includes(i.status)).length;

  const hasFilters = search !== "" || statusFilter !== "All" || priorityFilter !== "All" || sortOrder !== "newest";

  function resetFilters() {
    setSearch("");
    setStatusFilter("All");
    setPriorityFilter("All");
    setSortOrder("newest");
  }

  return (
    <div className="all-issues-page my-reports-minimal">
      <div className="issues-page-header">
        <div>
          <h1>My Reports</h1>
        </div>
        <div className="my-reports-head-actions">
          <button className="issues-refresh-btn" onClick={loadReports} disabled={loading}>
            {loading ? "Refreshing…" : "Refresh"}
          </button>
          <Link to="/report" className="my-reports-new">
            <Icon name="plus" size={15} strokeWidth={2.4} /> Report an issue
          </Link>
        </div>
      </div>

      <div className="issues-stats">
        <div className="issues-stat-card"><span>Total</span><h2>{issues.length}</h2></div>
        <div className="issues-stat-card"><span>Open</span><h2>{count("Open", "Reopened")}</h2></div>
        <div className="issues-stat-card"><span>In progress</span><h2>{count("Acknowledged", "Working")}</h2></div>
        <div className="issues-stat-card"><span>Resolved</span><h2>{count("Resolved", "Closed")}</h2></div>
      </div>

      <div className="issues-content-panel">
        <div className="issues-toolbar">
          <div className="issues-search">
            <Icon name="search" size={15} />
            <input
              type="text"
              placeholder="Search by title, ID or department..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
            {search && (
              <button onClick={() => setSearch("")} className="clear-search" aria-label="Clear search">×</button>
            )}
          </div>

          <div className="issues-filters">
            <div className="issues-filter-group">
              <label htmlFor="my-status-filter">Status</label>
              <select id="my-status-filter" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
                <option value="All">All Statuses</option>
                {STATUSES.map((s) => <option key={s} value={s}>{s}</option>)}
              </select>
            </div>

            <div className="issues-filter-group">
              <label htmlFor="my-priority-filter">Priority</label>
              <select id="my-priority-filter" value={priorityFilter} onChange={(e) => setPriorityFilter(e.target.value)}>
                <option value="All">All Priorities</option>
                {PRIORITIES.map((p) => <option key={p} value={p}>{p}</option>)}
              </select>
            </div>

            <div className="issues-filter-group">
              <label htmlFor="my-sort">Sort</label>
              <select id="my-sort" value={sortOrder} onChange={(e) => setSortOrder(e.target.value)}>
                <option value="newest">Newest first</option>
                <option value="oldest">Oldest first</option>
              </select>
            </div>

            {hasFilters && <button className="issues-reset-btn" onClick={resetFilters}>Reset</button>}
          </div>
        </div>

        <div className="issues-count">
          {filtered.length} {filtered.length === 1 ? "report" : "reports"}
        </div>

        {loading && issues.length === 0 ? (
          <div className="issues-empty"><h3>Loading your reports…</h3></div>
        ) : error ? (
          <div className="issues-empty">
            <h3>Something went wrong</h3>
            <p>{error}</p>
            <button onClick={loadReports}>Try again</button>
          </div>
        ) : filtered.length === 0 ? (
          <div className="issues-empty">
            <h3>{issues.length === 0 ? "No reports yet" : "No matching reports"}</h3>
            <p>{issues.length === 0 ? "Report a problem and it will show up here." : "Try changing your search or filters."}</p>
            {issues.length === 0
              ? <Link to="/report" className="my-reports-new">Report an issue</Link>
              : <button onClick={resetFilters}>Clear filters</button>}
          </div>
        ) : (
          <div className="issues-list">
            {filtered.map((issue) => (
              <Link to={`/issues/${issue.id}`} key={issue.id} className="issue-item">
                <div className="issue-item-main">
                  <h3>{issue.title}</h3>
                  <p className="issue-description">{issue.description || "No description provided."}</p>
                  <div className="issue-item-meta">
                    <span>#{issue.id}</span>
                    <span>{issue.department}</span>
                    {parseDbDate(issue.created_at) && <span>{ago(parseDbDate(issue.created_at))}</span>}
                    <span>{issue.assigned_to ? `assigned to ${issue.assigned_to}` : "not assigned yet"}</span>
                  </div>
                </div>
                <div className="issue-item-side">
                  <span className={`issue-priority-badge priority-${(issue.priority || "").toLowerCase()}`}>
                    {issue.priority}
                  </span>
                  <span className={`issue-status-badge status-${(issue.status || "").toLowerCase()}`}>
                    {issue.status}
                  </span>
                </div>
              </Link>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
