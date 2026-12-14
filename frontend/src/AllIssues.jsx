
import { useEffect, useMemo, useState } from "react";
import SlaBadge from "./SlaBadge";
import { Link, useLocation } from "react-router-dom";
import { getIssues, getUser } from "./api";
import Icon from "./Icons";
import "./AllIssues.css";

export default function AllIssues() {
  const notice = useLocation().state?.notice || "";
  const me = getUser();
  const myDepartment = me?.role === "agent" ? me.department : null;
  const [issues, setIssues] = useState([]);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("All");
  const [deptFilter, setDeptFilter] = useState("All");
  const [priorityFilter, setPriorityFilter] = useState("All");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  async function loadIssues() {
    try {
      setLoading(true);
      setError("");
      const data = await getIssues();
      setIssues(data);
    } catch {
      setError("Unable to load issues. Please try again.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadIssues();
  }, []);

  const filtered = useMemo(() => {
    return issues.filter((issue) => {
      const query = search.toLowerCase();

      const matchesSearch =
        (issue.title || "").toLowerCase().includes(query) ||
        (issue.description || "").toLowerCase().includes(query) ||
        String(issue.id).includes(query);

      const matchesStatus =
        statusFilter === "All" || issue.status === statusFilter;

      const matchesDepartment =
        deptFilter === "All" || issue.department === deptFilter;

      const matchesPriority =
        priorityFilter === "All" || issue.priority === priorityFilter;

      return (
        matchesSearch &&
        matchesStatus &&
        matchesDepartment &&
        matchesPriority
      );
    });
  }, [issues, search, statusFilter, deptFilter, priorityFilter]);

  const countStatus = (status) =>
    issues.filter((issue) => issue.status === status).length;

  const resetFilters = () => {
    setSearch("");
    setStatusFilter("All");
    setDeptFilter("All");
    setPriorityFilter("All");
  };

  const hasFilters =
    search !== "" ||
    statusFilter !== "All" ||
    deptFilter !== "All" ||
    priorityFilter !== "All";

  return (
    <div className="all-issues-page">

      {/* Page Header */}
      <div className="issues-page-header">

        <div>
          <h1>{me?.role === "agent" ? `${myDepartment || "My"} Issues` : "All Issues"}</h1>

          <p>
            {me?.role !== "agent"
              ? "Monitor, track and manage workplace issues across all departments."
              : myDepartment
                ? `Issues routed to the ${myDepartment} department. Issues of other departments go to their own agents.`
                : "You are not in a department yet. Ask a manager to set your department on the Users page."}
          </p>
        </div>

        <button
          className="issues-refresh-btn"
          onClick={loadIssues}
          disabled={loading}
        >
          {loading ? "Refreshing…" : "Refresh"}
        </button>

      </div>

      {notice && <div className="issues-notice">{notice}</div>}

      {/* Statistics */}
      <div className="issues-stats">

        <div className="issues-stat-card">
          <span>Total issues</span>
          <h2>{issues.length}</h2>
        </div>

        <div className="issues-stat-card">
          <span>Open</span>
          <h2>{countStatus("Open")}</h2>
        </div>

        <div className="issues-stat-card">
          <span>Working</span>
          <h2>{countStatus("Working")}</h2>
        </div>

        <div className="issues-stat-card">
          <span>Resolved</span>
          <h2>{countStatus("Resolved")}</h2>
        </div>

      </div>

      {/* Main Content */}
      <div className="issues-content-panel">

        <div className="issues-toolbar">
        {/* Search */}
        <div className="issues-search">
          <Icon name="search" size={15} />

          <input
            type="text"
            placeholder="Search by issue title, description or ID..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />

          {search && (
            <button
              onClick={() => setSearch("")}
              className="clear-search"
              aria-label="Clear search"
            >
              ×
            </button>
          )}
        </div>

        {/* Filters */}
        <div className="issues-filters">

          <div className="issues-filter-group">
            <label htmlFor="status-filter">Status</label>

            <select
              id="status-filter"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
            >
              <option value="All">All Statuses</option>
              <option value="Open">Open</option>
              <option value="Acknowledged">Acknowledged</option>
              <option value="Working">Working</option>
              <option value="Resolved">Resolved</option>
              <option value="Closed">Closed</option>
              <option value="Reopened">Reopened</option>
              <option value="Withdrawn">Withdrawn</option>
            </select>
          </div>

          <div className="issues-filter-group">
            <label htmlFor="department-filter">Department</label>

            <select
              id="department-filter"
              value={deptFilter}
              onChange={(e) => setDeptFilter(e.target.value)}
            >
              <option value="All">All Departments</option>
              {/* The departments these issues are in: also new and removed ones. */}
              {[...new Set(issues.map((i) => i.department).filter(Boolean))].sort().map((d) => (
                <option key={d} value={d}>{d}</option>
              ))}
            </select>
          </div>

          <div className="issues-filter-group">
            <label htmlFor="priority-filter">Priority</label>

            <select
              id="priority-filter"
              value={priorityFilter}
              onChange={(e) => setPriorityFilter(e.target.value)}
            >
              <option value="All">All Priorities</option>
              <option value="High">High</option>
              <option value="Medium">Medium</option>
              <option value="Low">Low</option>
            </select>
          </div>

          {hasFilters && (
            <button
              className="issues-reset-btn"
              onClick={resetFilters}
            >
              Reset
            </button>
          )}

        </div>
        </div>

        <div className="issues-count">
          {filtered.length} {filtered.length === 1 ? "issue" : "issues"}
        </div>

        {loading ? (

          <div className="issues-empty">
            <h3>Loading issues…</h3>
          </div>

        ) : error ? (

          <div className="issues-empty">
            <h3>Something went wrong</h3>
            <p>{error}</p>
            <button onClick={loadIssues}>Try Again</button>
          </div>

        ) : filtered.length === 0 ? (

          <div className="issues-empty">
            <h3>No issues found</h3>
            <p>
              {hasFilters
                ? "Try changing your search or filters."
                : "There are no reported issues yet."}
            </p>

            {hasFilters && (
              <button onClick={resetFilters}>
                Clear Filters
              </button>
            )}
          </div>

        ) : (

          <div className="issues-list">

            {filtered.map((issue) => (

              <Link
                to={`/issues/${issue.id}`}
                key={issue.id}
                className="issue-item"
              >

                <div className="issue-item-main">

                  <h3>{issue.title}</h3>

                  <p className="issue-description">
                    {issue.description || "No description provided."}
                  </p>

                  <div className="issue-item-meta">
                    <span>#{issue.id}</span>
                    <span>{issue.department}</span>
                    <span>by {issue.raised_by}</span>
                    {issue.assigned_to && (
                      <span>assigned to {issue.assigned_to}</span>
                    )}
                  </div>

                </div>

                <div className="issue-item-side">

                  <span
                    className={`issue-priority-badge priority-${(issue.priority || "").toLowerCase()}`}
                  >
                    {issue.priority}
                  </span>
                  <SlaBadge sla={issue.sla} />

                  <span
                    className={`issue-status-badge status-${(issue.status || "").toLowerCase()}`}
                  >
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
