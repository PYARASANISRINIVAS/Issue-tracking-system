import { useState } from "react";
import { addDepartment, removeDepartment } from "./api";
import Icon from "./Icons";
import CategoryEditor from "./CategoryEditor";
import "./Departments.css";

/* Admin: the departments issues can go to. Adding one makes it available
   everywhere (report form, assistant, routing, agents). Removing one stops new
   issues and routing to it; its open issues and agents stay as they are. */
export default function Departments({ departments, loading, error: loadError, onChanged, onRefresh }) {
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [editing, setEditing] = useState(null);   // department whose categories are open

  async function run(action) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const res = await action();
      setNotice(res?.message || "Saved.");
      await onChanged();
      return true;
    } catch (err) {
      setError(err.message || "Something went wrong. Please try again.");
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function handleAdd(e) {
    e.preventDefault();
    if (await run(() => addDepartment(name.trim()))) setName("");
  }

  function handleRemove(d) {
    const parts = [`Remove the ${d.name} department?`, "",
      "No new issues, routing or agents can go to it."];
    if (d.open_issues) parts.push(`Its ${d.open_issues} open ${d.open_issues === 1 ? "issue stays" : "issues stay"} with it until finished.`);
    if (d.agents) parts.push(`Its ${d.agents} ${d.agents === 1 ? "agent keeps" : "agents keep"} working those issues.`);
    parts.push("", "You can add it again later.");
    if (window.confirm(parts.join("\n"))) run(() => removeDepartment(d.name));
  }

  const only = departments.length <= 1;
  const totalOpen = departments.reduce((s, d) => s + d.open_issues, 0);
  const share = (n) => (totalOpen ? Math.round((n / totalOpen) * 100) : 0);

  return (
    <section className="dept-panel">
      <div className="dept-head">
        <div className="admin-title">
          <h2>Departments</h2>
          <span className="admin-counts">
            {departments.length} active · {departments.reduce((s, d) => s + d.agents, 0)} agents ·{" "}
            {departments.reduce((s, d) => s + d.open_issues, 0)} open issues
          </span>
        </div>
        <button type="button" className="admin-secondary admin-small" onClick={onRefresh} disabled={loading}>
          <Icon name="refresh" size={14} /> Refresh
        </button>
      </div>

      <form className="dept-add" onSubmit={handleAdd}>
        <label htmlFor="dept-name" className="dept-sr">New department name</label>
        <input
          id="dept-name"
          placeholder="New department, e.g. Legal"
          value={name}
          onChange={(e) => setName(e.target.value)}
          minLength={2}
          maxLength={40}
          pattern="\s*[A-Za-z][A-Za-z0-9 &\-]*\s*"
          title="2–40 characters: starts with a letter; letters, numbers, spaces, & or -"
          required
          disabled={busy}
        />
        <button type="submit" disabled={busy || name.trim().length < 2}>
          <Icon name="plus" size={15} strokeWidth={2.4} /> Add
        </button>
      </form>

      {(error || loadError) && <p className="dept-msg dept-err" role="alert">{error || loadError}</p>}
      {notice && <p className="dept-msg dept-ok" role="status">{notice}</p>}

      {loading && departments.length === 0 ? (
        <p className="dept-empty">Loading departments…</p>
      ) : (
        <ul className="dept-list">
          {departments.map((d) => (
            <li key={d.name} className={d.agents === 0 ? "dept-no-agents" : ""}>
              <span className="dept-initial" aria-hidden="true">{d.name.charAt(0).toUpperCase()}</span>
              <div className="dept-name">
                <strong>{d.name}</strong>
                <div className="dept-bar" title={`${share(d.open_issues)}% of all open issues`}>
                  <span style={{ width: `${share(d.open_issues)}%` }} />
                </div>
              </div>
              <div className="dept-stats">
                {d.agents === 0 ? (
                  <em className="dept-pill dept-warn"><Icon name="alert" size={12} /> No agents yet</em>
                ) : (
                  <span className="dept-pill"><Icon name="users" size={12} /> {d.agents} {d.agents === 1 ? "agent" : "agents"}</span>
                )}
                <span className={`dept-pill ${d.open_issues ? "dept-open" : ""}`}>
                  <Icon name="inbox" size={12} /> {d.open_issues} open
                </span>
              </div>
              <button type="button" className="admin-secondary admin-small" onClick={() => setEditing(d.name)} disabled={busy}
                aria-label={`Edit ${d.name} categories`}>
                <Icon name="layers" size={14} /> Categories ({d.categories})
              </button>
              <button
                type="button"
                className="dept-remove"
                onClick={() => handleRemove(d)}
                disabled={busy || only}
                title={only ? "Keep at least one department" : `Remove ${d.name}`}
                aria-label={`Remove ${d.name} department`}
              >
                <Icon name="trash" size={16} />
              </button>
            </li>
          ))}
        </ul>
      )}

      {editing && (
        <CategoryEditor department={editing} onClose={() => setEditing(null)}
          onSaved={async (msg) => { setEditing(null); setError(""); setNotice(msg); await onChanged(); }} />
      )}
    </section>
  );
}
