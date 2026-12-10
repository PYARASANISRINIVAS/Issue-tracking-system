
import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { raiseIssue, getIssues, getUser, getTaxonomy } from "./api";
import IntakeChat from "./IntakeChat";
import Icon from "./Icons";
import "./ReportIssue.css";

const DEPARTMENTS = [
  "IT",
  "HR",
  "Administration",
  "Operations",
  "Finance",
];

const PRIORITIES = [
  { value: "Low", color: "low" },
  { value: "Medium", color: "medium" },
  { value: "High", color: "high" },
  { value: "Urgent", color: "urgent" },
];

function MyReportsPreview({ issues, loading, error, navigate }) {
  if (loading) {
    return <div className="report-empty">Loading your reports...</div>;
  }

  if (error) {
    return <div className="report-empty">{error}</div>;
  }

  if (!issues.length) {
    return (
      <div className="report-empty">
        <strong>No reports yet</strong>
        <p>Your submitted issues will appear in My Reports.</p>
      </div>
    );
  }

  return (
    <div className="preview-list">
      {issues.slice(0, 4).map((issue) => (
        <button
          type="button"
          className="preview-report"
          key={issue.id}
          onClick={() => navigate(`/issues/${issue.id}`)}
        >
          <div className="preview-report-top">
            <span className="preview-report-id">
              #{issue.id}
            </span>

            <span
              className={`preview-status status-${(issue.status || "open")
                .toLowerCase()
                .replace(/\s+/g, "-")}`}
            >
              {issue.status || "Open"}
            </span>
          </div>

          <strong>{issue.title}</strong>

          <div className="preview-report-meta">
            <span>{issue.department}</span>
            <span>{issue.priority || "Medium"} Priority</span>
          </div>
        </button>
      ))}
    </div>
  );
}

export default function ReportIssue() {
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [department, setDepartment] = useState("IT");
  const [priority, setPriority] = useState("Medium");
  const [category, setCategory] = useState("");
  const [subCategory, setSubCategory] = useState("");

  // "chat" = the assistant; "form" = fill everything in yourself.
  const [mode, setMode] = useState("chat");
  const [taxonomy, setTaxonomy] = useState(null);

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const [myIssues, setMyIssues] = useState([]);
  const [reportsLoading, setReportsLoading] = useState(true);
  const [reportsError, setReportsError] = useState("");

  const navigate = useNavigate();
  const user = getUser();

  useEffect(() => {
    loadMyReports();
    getTaxonomy()
      .then((t) => {
        setTaxonomy(t.departments);
        // IT may have been removed by an admin: start on a department that exists.
        setDepartment((d) => (d in t.departments ? d : Object.keys(t.departments)[0] || d));
      })
      .catch(() => setTaxonomy(null));
  }, []);

  const departments = taxonomy ? Object.keys(taxonomy) : DEPARTMENTS;
  const categories = taxonomy ? Object.keys(taxonomy[department] || {}) : [];
  const subCategories = (taxonomy && category && taxonomy[department]?.[category]) || [];

  function switchToForm(prefill) {
    if (prefill && !description) setDescription(prefill);
    setMode("form");
  }

  async function loadMyReports() {
    try {
      setReportsLoading(true);
      setReportsError("");

      const data = await getIssues();
      const allIssues = Array.isArray(data)
        ? data
        : data?.issues || [];

      const ownIssues = allIssues
        .filter((issue) => issue.raised_by === user?.username)
        .sort((a, b) => {
          return (
            new Date(b.created_at || 0) -
            new Date(a.created_at || 0)
          );
        });

      setMyIssues(ownIssues);
    } catch (err) {
      setReportsError("Unable to load your reports.");
    } finally {
      setReportsLoading(false);
    }
  }

  async function handleSubmit(e) {
    e.preventDefault();

    if (!title.trim()) {
      setError("Please enter an issue title.");
      return;
    }

    try {
      setLoading(true);
      setError("");

      await raiseIssue({
        title: title.trim(),
        description: description.trim(),
        department,
        category: category || null,
        sub_category: subCategory || null,
        priority,
      });

      navigate("/my");
    } catch (err) {
      setError(
        err?.message ||
        "Unable to submit your issue. Please try again."
      );
    } finally {
      setLoading(false);
    }
  }

  function handleReset() {
    setTitle("");
    setDescription("");
    setDepartment(departments[0] || "IT");
    setCategory("");
    setSubCategory("");
    setPriority("Medium");
    setError("");
  }

  return (
    <div className="report-page">
      <div className="report-container">

        {/* Page Header */}
        <header className="report-header">
          <div className="report-title">
            <span className="report-title-icon"><Icon name="help" size={22} /></span>
            <div>
              <h1>Report an issue</h1>
              <p>
                {mode === "chat"
                  ? "Chat with the AI first. You can switch to a form at any time."
                  : "Fill in the details and we'll send it to the right team."}
              </p>
            </div>
          </div>
          {mode === "form" && (
            <button type="button" className="report-mode-link" onClick={() => setMode("chat")}>
              <span className="ai-glow-icon"><Icon name="sparkles" size={14} /></span>
              Use the AI assistant
            </button>
          )}
        </header>

        <div className="report-workspace">

          {/* Assistant chat, or the form */}
          {mode === "chat" ? (
          <section className="report-form-card">
            <IntakeChat taxonomy={taxonomy} onUseForm={switchToForm} />
          </section>
          ) : (
          <section className="report-form-card report-form-mode">

            {error && (
              <div className="report-error" role="alert">
                {error}
              </div>
            )}

            <form onSubmit={handleSubmit}>

              {/* Issue Title */}
              <div className="report-field">
                <label htmlFor="issue-title">
                  Title <span>*</span>
                </label>

                <input
                  id="issue-title"
                  type="text"
                  placeholder="e.g. Unable to access company email"
                  value={title}
                  onChange={(e) => {
                    setTitle(e.target.value);
                    setError("");
                  }}
                  maxLength={150}
                  required
                />

                <div className="field-meta">
                  <small>{title.length}/150</small>
                </div>
              </div>

              {/* Description */}
              <div className="report-field">
                <label htmlFor="issue-description">
                  Description
                </label>

                <textarea
                  id="issue-description"
                  placeholder="Describe the issue, when it started, and any relevant details..."
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  rows={4}
                  maxLength={2000}
                />

                <div className="field-meta">
                  <small>{description.length}/2000</small>
                </div>
              </div>

              {/* Department, category and sub-category */}
              <div className="report-fields-row">

                <div className="report-field">
                  <label htmlFor="issue-department">
                    Department <span>*</span>
                  </label>

                  <select
                    id="issue-department"
                    value={department}
                    onChange={(e) => {
                      setDepartment(e.target.value);
                      setCategory("");
                      setSubCategory("");
                    }}
                    required
                  >
                    {departments.map((item) => (
                      <option key={item} value={item}>
                        {item}
                      </option>
                    ))}
                  </select>
                </div>

                {categories.length > 0 && (
                  <div className="report-field">
                    <label htmlFor="issue-category">
                      Category
                    </label>
                    <select
                      id="issue-category"
                      value={category}
                      onChange={(e) => {
                        setCategory(e.target.value);
                        setSubCategory("");
                      }}
                    >
                      <option value="">Not sure</option>
                      {categories.map((c) => (
                        <option key={c} value={c}>{c}</option>
                      ))}
                    </select>
                  </div>
                )}

                {subCategories.length > 0 && (
                  <div className="report-field">
                    <label htmlFor="issue-subcategory">
                      Sub-category
                    </label>
                    <select
                      id="issue-subcategory"
                      value={subCategory}
                      onChange={(e) => setSubCategory(e.target.value)}
                    >
                      <option value="">Not sure</option>
                      {subCategories.map((s) => (
                        <option key={s} value={s}>{s}</option>
                      ))}
                    </select>
                  </div>
                )}

              </div>

              {/* Priority on its own row so the buttons never get squeezed */}
                <div className="report-field">
                  <label id="priority-label">
                    Priority <span>*</span>
                  </label>

                  <div className="priority-options" role="group" aria-labelledby="priority-label">
                    {PRIORITIES.map((item) => (
                      <button
                        key={item.value}
                        type="button"
                        className={`priority-option ${item.color} ${
                          priority === item.value ? "selected" : ""
                        }`}
                        onClick={() => setPriority(item.value)}
                        aria-pressed={priority === item.value}
                      >
                        <span className="priority-indicator" />
                        {item.value}
                      </button>
                    ))}
                  </div>
                </div>

              {/* Form Footer */}
              <div className="report-form-footer">
                <div className="report-actions">
                  <button
                    type="button"
                    className="report-clear-btn"
                    onClick={handleReset}
                    disabled={loading}
                  >
                    Clear
                  </button>

                  <button
                    type="submit"
                    className="report-submit-btn"
                    disabled={loading || !title.trim()}
                  >
                    {loading ? "Submitting…" : "Submit issue"}
                  </button>
                </div>
              </div>

            </form>
          </section>
          )}



        </div>
      </div>
    </div>
  );
}
