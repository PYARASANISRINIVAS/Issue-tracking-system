import { useCallback, useEffect, useState } from "react";
import { getAlerts, createAlert, updateAlert, deleteAlert, getTaxonomy, getUser } from "./api";
import Icon from "./Icons";
import { utcToLocal, utcToInput, inputToIso, nowInput } from "./time";
import "./AllIssues.css";
import "./Alerts.css";

const EMPTY = { title: "", message: "", starts_at: "", ends_at: "" };

/* Department alerts: notices like "Wi-Fi will not work today". Agents post them for
   their own department, managers for any; employees see the ones active now. Posting
   or editing one notifies employees, and the assistant mentions it before a ticket. */
export default function Alerts() {
  const user = getUser();
  const role = user?.role;
  const canManage = role === "agent" || role === "manager";
  const ownDept = role === "agent" ? user?.department : "";

  const [items, setItems] = useState([]);
  const [departments, setDepartments] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState(null);   // null: closed, "new", or an alert id
  const [form, setForm] = useState({ ...EMPTY, department: ownDept || "" });

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setItems(await getAlerts());
      setError("");
    } catch (err) {
      setError(err.message || "Could not load the alerts.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let live = true;
    getAlerts()
      .then((rows) => { if (live) setItems(rows); })
      .catch((err) => { if (live) setError(err.message || "Could not load the alerts."); })
      .finally(() => { if (live) setLoading(false); });
    if (role === "manager") {
      getTaxonomy().then((t) => { if (live) setDepartments(Object.keys(t || {})); }).catch(() => {});
    }
    return () => { live = false; };
  }, [role]);

  function openNew() {
    setNotice("");
    setError("");
    setForm({ ...EMPTY, starts_at: nowInput(), department: ownDept || departments[0] || "" });
    setEditing("new");
  }

  function openEdit(a) {
    setNotice("");
    setError("");
    setForm({
      department: a.department, title: a.title, message: a.message || "",
      starts_at: utcToInput(a.starts_at), ends_at: utcToInput(a.ends_at),
    });
    setEditing(a.id);
  }

  async function save(e) {
    e.preventDefault();
    const body = {
      department: form.department, title: form.title.trim(), message: form.message.trim() || null,
      starts_at: inputToIso(form.starts_at), ends_at: inputToIso(form.ends_at),
    };
    setBusy(true);
    setError("");
    try {
      if (editing === "new") await createAlert(body);
      else await updateAlert(editing, body);
      setNotice(editing === "new" ? "Alert posted. Employees have been notified." : "Alert updated. Employees have been notified.");
      setEditing(null);
      await load();
    } catch (err) {
      setError(err.message || "Could not save the alert.");
    } finally {
      setBusy(false);
    }
  }

  async function remove(a) {
    if (!window.confirm(`Delete the alert "${a.title}"?\n\nIt disappears for everyone, along with its notifications.`)) return;
    setBusy(true);
    setError("");
    try {
      await deleteAlert(a.id);
      setNotice("Alert deleted.");
      if (editing === a.id) setEditing(null);
      await load();
    } catch (err) {
      setError(err.message || "Could not delete the alert.");
    } finally {
      setBusy(false);
    }
  }

  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));

  return (
    <div className="all-issues-page alerts-page">
      <div className="issues-page-header">
        <div>
          <h1>Alerts</h1>
          <p className="alerts-sub">
            {canManage
              ? "Tell everyone about a known problem. The assistant mentions it before an employee raises a ticket."
              : "Known problems the departments are already working on."}
          </p>
        </div>
        <div className="alerts-head-actions">
          <button className="issues-refresh-btn" onClick={load} disabled={loading}>
            {loading ? "Refreshing…" : "Refresh"}
          </button>
          {canManage && editing === null && (
            <button type="button" className="alerts-new" onClick={openNew} disabled={role === "agent" && !ownDept}>
              <Icon name="plus" size={15} strokeWidth={2.4} /> New alert
            </button>
          )}
        </div>
      </div>

      {error && <div className="alerts-msg err" role="alert"><Icon name="alert" size={15} /> {error}</div>}
      {notice && <div className="alerts-msg ok" role="status"><Icon name="check" size={15} /> {notice}</div>}

      {editing !== null && (
        <form className="alerts-form" onSubmit={save}>
          <h2>{editing === "new" ? "New alert" : "Edit alert"}</h2>
          <div className="alerts-grid">
            <label>
              Department
              {role === "manager" ? (
                <select value={form.department} onChange={set("department")} required>
                  {departments.map((d) => <option key={d} value={d}>{d}</option>)}
                </select>
              ) : (
                <input value={form.department} disabled />
              )}
            </label>
            <label className="wide">
              Title
              <input value={form.title} onChange={set("title")} maxLength={120} required minLength={3}
                placeholder="Wi-Fi will not work on floor 2 today" />
            </label>
            <label className="full">
              Details <small>(optional)</small>
              <textarea value={form.message} onChange={set("message")} maxLength={1000} rows={3}
                placeholder="The router is being replaced. Use the wired ports or the guest network meanwhile." />
            </label>
            <label>
              Starts <small>(optional, now by default)</small>
              <input type="datetime-local" value={form.starts_at} onChange={set("starts_at")} />
            </label>
            <label>
              Ends <small>(empty: until deleted)</small>
              <input type="datetime-local" value={form.ends_at} onChange={set("ends_at")} />
            </label>
          </div>
          <div className="alerts-form-actions">
            <button type="button" className="alerts-btn" onClick={() => setEditing(null)} disabled={busy}>Cancel</button>
            <button type="submit" className="alerts-new" disabled={busy}>
              {busy ? "Saving…" : editing === "new" ? "Post alert" : "Save changes"}
            </button>
          </div>
        </form>
      )}

      {!loading && items.length === 0 ? (
        <div className="alerts-empty">
          <Icon name="checkCircle" size={22} />
          <p>{canManage ? "No alerts. Post one when something is down for everyone." : "No alerts right now."}</p>
        </div>
      ) : (
        <ul className="alerts-list">
          {items.map((a) => (
            <li key={a.id} className={a.active ? "active" : "inactive"}>
              <span className="alerts-icon"><Icon name="alert" size={18} /></span>
              <div className="alerts-body">
                <div className="alerts-top">
                  <span className="alerts-dept">{a.department}</span>
                  <span className={`alerts-state ${a.active ? "on" : "off"}`}>{a.active ? "Active" : "Ended"}</span>
                </div>
                <strong>{a.title}</strong>
                {a.message && <p>{a.message}</p>}
                <small>
                  From {utcToLocal(a.starts_at)}
                  {a.ends_at ? ` · ${a.active ? "until" : "ended"} ${utcToLocal(a.ends_at)}` : " · until deleted"}
                  {" · "}posted by {a.created_by}{a.updated_by ? `, edited by ${a.updated_by}` : ""}
                </small>
              </div>
              {canManage && (role === "manager" || a.department === ownDept) && (
                <div className="alerts-row-actions">
                  <button type="button" className="alerts-btn" onClick={() => openEdit(a)} disabled={busy}>
                    <Icon name="edit" size={14} /> Edit
                  </button>
                  <button type="button" className="alerts-btn danger" onClick={() => remove(a)} disabled={busy}>
                    <Icon name="x" size={14} /> Delete
                  </button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
