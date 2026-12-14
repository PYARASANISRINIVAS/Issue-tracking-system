
import { useEffect, useMemo, useState } from "react";
import SlaBadge from "./SlaBadge";
import { Link } from "react-router-dom";
import {
  getIssues,
  getRole,
  updateStatus,
  getActivity,
} from "./api";
import "./AllIssues.css";

export default function AllIssues() {
  const [issues, setIssues] = useState([]);
  const [history, setHistory] = useState({});
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("All");
  const [departmentFilter, setDepartmentFilter] = useState("All");
  const [priorityFilter, setPriorityFilter] = useState("All");
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState(null);
  const [error, setError] = useState("");

  const role = getRole();

  async function load() {
    try {
      const data = await getIssues();
      setIssues(data);
      setError("");
    } catch {
      setError("Unable to load issues. Please try again.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
  }, []);

  async function change(id, status) {
    try {
      setBusyId(id);
      setError("");
      await updateStatus(id, status);
      await load();
    } catch (err) {
      setError(err?.response?.data?.detail || "Unable to update issue status.");
    } finally {
      setBusyId(null);
    }
  }

  async function showHistory(id) {
    try {
      if (history[id]) {
        setHistory((previous) => {
          const updated = { ...previous };
          delete updated[id];
          return updated;
        });
        return;
      }

      const rows = await getActivity(id);
      setHistory((previous) => ({ ...previous, [id]: rows }));
    } catch {
      setError("Unable to load issue history.");
    }
  }

  const departments = useMemo(
    () => [...new Set(issues.map((issue) => issue.department).filter(Boolean))],
    [issues]
  );

  const filteredIssues = useMemo(() => {
    return issues.filter((issue) => {
      const query = search.toLowerCase();

      const matchesSearch =
        !query ||
        String(issue.id).includes(query) ||
        issue.title?.toLowerCase().includes(query) ||
        issue.description?.toLowerCase().includes(query) ||
        issue.raised_by?.toLowerCase().includes(query) ||
        issue.assigned_to?.toLowerCase().includes(query);

      const matchesStatus =
        statusFilter === "All" || issue.status === statusFilter;

      const matchesDepartment =
        departmentFilter === "All" ||
        issue.department === departmentFilter;

      const matchesPriority =
        priorityFilter === "All" || issue.priority === priorityFilter;

      return (
        matchesSearch &&
        matchesStatus &&
        matchesDepartment &&
        matchesPriority
      );
    });
  }, [issues, search, statusFilter, departmentFilter, priorityFilter]);

  const countStatus = (status) =>
    issues.filter((issue) => issue.status === status).length;

  if (loading) {
    return (
      <div className="all-issues-loading">
        <div className="all-issues-spinner"></div>
        Loading issues...
      </div>
    );
  }

  return (
    <div className="all-issues-page">

      {/* Header */}
      <div className="all-issues-header">
        <div>
          <span className="all-issues-eyebrow">ISSUE MANAGEMENT</span>
          <h1>All Issues</h1>
          <p>Monitor, manage and track reported workplace issues.</p>
        </div>

        <button className="issues-refresh-btn" onClick={load}>
          ↻ Refresh
        </button>
      </div>

      {error && (
        <div className="issues-error">
          {error}
        </div>
      )}

      {/* Statistics */}
      <div className="issues-stats-grid">
        <div className="issues-stat-card">
          <div className="issues-stat-icon purple">▤</div>
          <div>
            <span>Total Issues</span>
            <strong>{issues.length}</strong>
          </div>
        </div>

        <div className="issues-stat-card">
          <div className="issues-stat-icon orange">◷</div>
          <div>
            <span>Open</span>
            <strong>{countStatus("Open")}</strong>
          </div>
        </div>

        <div className="issues-stat-card">
          <div className="issues-stat-icon blue">⚙</div>
          <div>
            <span>Working</span>
            <strong>{countStatus("Working")}</strong>
          </div>
        </div>

        <div className="issues-stat-card">
          <div className="issues-stat-icon green">✓</div>
          <div>
            <span>Resolved</span>
            <strong>{countStatus("Resolved")}</strong>
          </div>
        </div>
      </div>

      {/* Filters */}
      <section className="issues-filter-card">
        <div className="issues-filter-heading">
          <div>
            <h2>Issue Directory</h2>
            <p>Search and filter issues by their details.</p>
          </div>

          <span className="issues-result-count">
            {filteredIssues.length} of {issues.length} issues
          </span>
        </div>

        <div className="issues-filter-controls">
          <div className="issues-search-box">
            <span>⌕</span>
            <input
              type="text"
              placeholder="Search by title, ID, requester or assignee..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>

          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
          >
            <option value="All">All Statuses</option>
            {[
              "Open",
              "Acknowledged",
              "Working",
              "Resolved",
              "Closed",
              "Reopened",
              "Withdrawn",
            ].map((status) => (
              <option key={status} value={status}>{status}</option>
            ))}
          </select>

          <select
            value={departmentFilter}
            onChange={(e) => setDepartmentFilter(e.target.value)}
          >
            <option value="All">All Departments</option>
            {departments.map((department) => (
              <option key={department} value={department}>
                {department}
              </option>
            ))}
          </select>

          <select
            value={priorityFilter}
            onChange={(e) => setPriorityFilter(e.target.value)}
          >
            <option value="All">All Priorities</option>
            <option value="High">High Priority</option>
            <option value="Medium">Medium Priority</option>
            <option value="Low">Low Priority</option>
          </select>
        </div>
      </section>

      {/* Issue Cards */}
      <div className="all-issues-list">

        {filteredIssues.length === 0 ? (
          <div className="issues-empty-state">
            <div className="issues-empty-icon">⌕</div>
            <h3>No issues found</h3>
            <p>Try changing your search or filter criteria.</p>
            <button
              onClick={() => {
                setSearch("");
                setStatusFilter("All");
                setDepartmentFilter("All");
                setPriorityFilter("All");
              }}
            >
              Clear Filters
            </button>
          </div>
        ) : (
          filteredIssues.map((issue) => (
            <article className="all-issue-card" key={issue.id}>

              <div className="all-issue-top">
                <div className="all-issue-title-area">
                  <div className="all-issue-id">ISSUE #{issue.id}</div>
                  <Link
                    to={`/issues/${issue.id}`}
                    className="all-issue-title"
                  >
                    {issue.title}
                  </Link>
                </div>

                <div className="all-issue-badges">
                  <span
                    className={`all-issue-badge status-${issue.status?.toLowerCase().replace(/\s+/g, "-")}`}
                  >
                    {issue.status}
                  </span>

                  <span
                    className={`all-issue-badge priority-${issue.priority?.toLowerCase()}`}
                  >
                    {issue.priority}
                  </span>
                  <SlaBadge sla={issue.sla} />
                </div>
              </div>

              <p className="all-issue-description">
                {issue.description || "No description provided."}
              </p>

              <div className="all-issue-meta">
                <div>
                  <span>Department</span>
                  <strong>{issue.department}</strong>
                </div>

                <div>
                  <span>Reported By</span>
                  <strong>{issue.raised_by}</strong>
                </div>

                <div>
                  <span>Assigned To</span>
                  <strong>{issue.assigned_to || "Unassigned"}</strong>
                </div>

                <div>
                  <span>Created At</span>
                  <strong>{issue.created_at}</strong>
                </div>
              </div>

              {/* Actions */}
              <div className="all-issue-actions">

                {role === "agent" && (
                  <>
                    <button
                      className="issue-action-secondary"
                      disabled={busyId === issue.id}
                      onClick={() => change(issue.id, "Acknowledged")}
                    >
                      Acknowledge
                    </button>

                    <button
                      className="issue-action-secondary"
                      disabled={busyId === issue.id}
                      onClick={() => change(issue.id, "Working")}
                    >
                      Start Working
                    </button>

                    <button
                      className="issue-action-primary"
                      disabled={busyId === issue.id}
                      onClick={() => change(issue.id, "Resolved")}
                    >
                      Resolve
                    </button>
                  </>
                )}

                <button
                  className="issue-action-history"
                  onClick={() => showHistory(issue.id)}
                >
                  {history[issue.id] ? "Hide History ↑" : "View History ↓"}
                </button>

                <Link
                  to={`/issues/${issue.id}`}
                  className="issue-view-link"
                >
                  View Details →
                </Link>
              </div>

              {/* Activity History */}
              {history[issue.id] && (
                <div className="all-issue-history">
                  <h4>Activity History</h4>

                  {history[issue.id].length === 0 ? (
                    <p className="no-history">No activity recorded.</p>
                  ) : (
                    history[issue.id].map((activity) => (
                      <div className="all-history-item" key={activity.id}>
                        <div className="all-history-dot"></div>

                        <div>
                          <strong>{activity.action}</strong>
                          <p>
                            {activity.created_at} · {activity.actor}
                          </p>

                          {(activity.from_status || activity.to_status) && (
                            <span>
                              {activity.from_status || "—"} → {activity.to_status}
                            </span>
                          )}

                          {activity.note && (
                            <p>{activity.note}</p>
                          )}
                        </div>
                      </div>
                    ))
                  )}
                </div>
              )}

            </article>
          ))
        )}

      </div>
    </div>
  );
}
