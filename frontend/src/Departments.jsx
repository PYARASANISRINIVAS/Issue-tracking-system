import { useState } from "react";
import { addDepartment, removeDepartment } from "./api";
import Icon from "./Icons";
import "./Departments.css";

/* Admin: the departments issues can go to. Adding one makes it available
   everywhere (report form, assistant, routing, agents). Removing one stops new
   issues and routing to it; its open issues and agents stay as they are. */
export default function Departments({ departments, loading, error: loadError, onChanged }) {
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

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

  return (
    <section className="dept-panel">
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
            <li key={d.name}>
              <div className="dept-name">
                <strong>{d.name}</strong>
                <span>
                  {d.agents} {d.agents === 1 ? "agent" : "agents"} · {d.open_issues} open{" "}
                  {d.open_issues === 1 ? "issue" : "issues"}
                </span>
              </div>
              <button
                type="button"
                className="dept-remove"
                onClick={() => handleRemove(d)}
                disabled={busy || only}
                title={only ? "Keep at least one department" : `Remove ${d.name}`}
                aria-label={`Remove ${d.name} department`}
              >
                Remove
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
