import { useCallback, useEffect, useState } from "react";
import SlaAdmin from "./SlaAdmin";
import CommonRulesAdmin from "./CommonRulesAdmin";
import {
  getUsers, createUser, updateUser, resetUserPassword, getEmailStatus,
  updateUserRole, updateUserDepartment, updateUserAvailability, deleteUser, getUser, getDepartments,
} from "./api";
import Departments from "./Departments";
import Icon from "./Icons";
import Modal from "./Modal";
import "./Admin.css";

const ROLE_LABEL = { employee: "Employee", agent: "Agent", manager: "Manager" };
const ROLE_ORDER = { manager: 0, agent: 1, employee: 2 };
const ROLE_FILTERS = [["all", "All users"], ["manager", "Managers"], ["agent", "Agents"], ["employee", "Employees"]];
const AVATAR_TONES = ["indigo", "sky", "teal", "amber", "rose", "violet"];
const avatarTone = (name) => AVATAR_TONES[[...name].reduce((s, c) => s + c.charCodeAt(0), 0) % AVATAR_TONES.length];
const MOBILE_PATTERN = "\\s*\\+?[0-9][0-9 \\-]{5,20}[0-9]\\s*";

/* The new password, shown once, and whether it was emailed. */
export function PasswordResult({ result, onDone, onAnother }) {
  const [copied, setCopied] = useState(false);
  async function copy() {
    try {
      await navigator.clipboard.writeText(`Username: ${result.username}\nPassword: ${result.password}`);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  }
  return (
    <div className="admin-created">
      <div className="admin-created-head">
        <span className="admin-created-icon"><Icon name={result.kind === "reset" ? "key" : "checkCircle"} size={20} /></span>
        <p>
          {result.kind === "reset"
            ? <>New password for <strong>{result.username}</strong>. The old one no longer works.</>
            : <><strong>{result.username}</strong> can sign in now.</>}
        </p>
      </div>
      <div className="admin-cred">
        <dl>
          <div><dt>Username</dt><dd><code>{result.username}</code></dd></div>
          <div><dt>Password</dt><dd><code>{result.password}</code></dd></div>
        </dl>
        <button type="button" className={`admin-copy ${copied ? "done" : ""}`} onClick={copy}>
          <Icon name={copied ? "check" : "clipboard"} size={15} />
          {copied ? "Copied both" : "Copy username & password"}
        </button>
      </div>
      {result.emailed ? (
        <p className="admin-mail ok"><Icon name="mail" size={14} /> Emailed to {result.email}</p>
      ) : (
        <p className="admin-mail warn">
          <Icon name="alert" size={14} /> {result.email_problem || "Not emailed."} Copy the password and send it yourself;
          it is shown only once.
        </p>
      )}
      <div className="admin-modal-actions">
        {onAnother && <button type="button" className="admin-secondary" onClick={onAnother}>Add another</button>}
        <button type="button" className="admin-primary" onClick={onDone}>Done</button>
      </div>
    </div>
  );
}

/* Add a user, or edit one (contact details, role, department, password reset). */
function UserDialog({ editing, departments, mailReady, onClose, onSaved }) {
  const isEdit = Boolean(editing);
  const [form, setForm] = useState(() => ({
    username: editing?.username || "",
    email: editing?.email || "",
    mobile: editing?.mobile || "",
    teams_upn: editing?.teams_upn || "",
    role: editing?.role || "employee",
    department: editing?.department || "",
  }));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState(null);
  const set = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.value }));

  async function save(e) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      if (!isEdit) {
        const res = await createUser({
          username: form.username.trim(), email: form.email.trim(), mobile: form.mobile.trim(),
          teams_upn: form.teams_upn.trim() || null, role: form.role, department: form.role === "agent" ? form.department : null,
        });
        setResult({ ...res, kind: "created" });
        await onSaved(`User ${res.username} created.`);
        return;
      }
      await updateUser(editing.id, {
        email: form.email.trim(), mobile: form.mobile.trim(), teams_upn: form.teams_upn.trim() || null,
      });
      if (form.role !== editing.role) await updateUserRole(editing.id, form.role);
      if (form.role === "agent" && form.department && form.department !== editing.department) {
        await updateUserDepartment(editing.id, form.department);
      }
      await onSaved(`${editing.username} updated.`);
      onClose();
    } catch (err) {
      setError(err.message || "Could not save. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  async function reset() {
    if (!window.confirm(`Reset the password for ${editing.username}?\n\nTheir current password stops working at once.`)) return;
    setBusy(true);
    setError("");
    try {
      const res = await resetUserPassword(editing.id);
      setResult({ ...res, kind: "reset" });
      await onSaved(`Password reset for ${editing.username}.`);
    } catch (err) {
      setError(err.message || "Could not reset the password.");
    } finally {
      setBusy(false);
    }
  }

  function another() {
    setResult(null);
    setForm({ username: "", email: "", mobile: "", teams_upn: "", role: "employee", department: "" });
  }

  const title = result ? (result.kind === "reset" ? "Password reset" : "User created")
    : isEdit ? `Edit ${editing.username}` : "Add user";

  return (
    <Modal title={title} onClose={onClose}>
      {result ? (
        <PasswordResult result={result} onDone={onClose} onAnother={isEdit ? null : another} />
      ) : (
        <form className="admin-add-form" onSubmit={save}>
          {error && <p className="admin-msg admin-err" role="alert">{error}</p>}

          {!isEdit && (
            <label className="admin-field">
              <span>Username</span>
              <input type="text" value={form.username} onChange={set("username")} minLength={3} maxLength={50}
                pattern="[A-Za-z0-9_.\-]+" title="3–50 characters: letters, numbers, dot, underscore or hyphen"
                autoFocus required />
            </label>
          )}

          <div className="admin-form-row">
            <label className="admin-field">
              <span>Email</span>
              <input type="email" placeholder="name@gmail.com" value={form.email} onChange={set("email")}
                maxLength={254} autoFocus={isEdit} required />
            </label>
            <label className="admin-field">
              <span>Mobile</span>
              <input type="tel" placeholder="+91 98765 43210" value={form.mobile} onChange={set("mobile")}
                pattern={MOBILE_PATTERN} title="7–15 digits; may start with + and contain spaces" maxLength={24}
                required />
            </label>
          </div>

          <label className="admin-field">
            <span>Teams account <em className="admin-optional">(optional)</em></span>
            <input type="email" placeholder="Their Microsoft Teams sign-in, e.g. name@company.com"
              value={form.teams_upn} onChange={set("teams_upn")} maxLength={254} />
            <small className="admin-field-hint">
              {isEdit && editing.teams_linked && form.teams_upn.trim().toLowerCase() === (editing.teams_upn || "")
                ? "Linked: they're already using the Teams bot."
                : "They can chat with the ticket bot in Teams once this is saved."}
            </small>
          </label>

          <div className="admin-form-row">
            <label className="admin-field">
              <span>Role</span>
              <select id="new-role" value={form.role} onChange={set("role")}>
                {Object.entries(ROLE_LABEL).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
              </select>
            </label>
            {form.role === "agent" && (
              <label className="admin-field">
                <span>Department</span>
                <select id="new-department" value={form.department} onChange={set("department")} required>
                  <option value="">Choose</option>
                  {departments.map((d) => <option key={d} value={d}>{d}</option>)}
                </select>
              </label>
            )}
          </div>

          {isEdit ? (
            <div className="admin-reset">
              <div>
                <strong>Password</strong>
                <span>Make a new one{mailReady ? " and email it to them" : ""}.</span>
              </div>
              <button type="button" className="admin-secondary" onClick={reset} disabled={busy}>
                <Icon name="key" size={14} /> Reset password
              </button>
            </div>
          ) : (
            <p className="admin-dim admin-note">
              <Icon name={mailReady ? "mail" : "info"} size={13} />
              {mailReady
                ? "A password is created and emailed to them with their username."
                : "A password is created automatically. Email isn't set up, so you'll send it yourself."}
            </p>
          )}

          <div className="admin-modal-actions">
            <button type="button" className="admin-secondary" onClick={onClose}>Cancel</button>
            <button type="submit" className="admin-primary" disabled={busy}>
              {busy ? "Saving…" : isEdit ? "Save" : "Add user"}
            </button>
          </div>
        </form>
      )}
    </Modal>
  );
}

export default function Admin() {
  const [view, setView] = useState("users");   // "users" | "departments"
  const [departments, setDepartments] = useState([]);   // [{name, agents, open_issues}]
  const [deptLoading, setDeptLoading] = useState(true);
  const [deptError, setDeptError] = useState("");
  const [users, setUsers] = useState([]);
  const [query, setQuery] = useState("");
  const [roleFilter, setRoleFilter] = useState("all");
  const [loading, setLoading] = useState(true);
  const [updatingId, setUpdatingId] = useState(null);
  const [deletingId, setDeletingId] = useState(null);
  const [dialog, setDialog] = useState(null);   // null | { user: null (add) | user (edit) }
  const [mailReady, setMailReady] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");

  const currentUsername = getUser()?.username;

  async function loadUsers() {
    try {
      setLoading(true);
      setUsers(await getUsers());
      setError("");
    } catch (err) {
      setError(err.message || "Unable to load users. Please try again.");
    } finally {
      setLoading(false);
    }
  }

  async function loadDepartments() {
    try {
      setDeptLoading(true);
      setDepartments(await getDepartments());
      setDeptError("");
    } catch (err) {
      setDeptError(err.message || "Unable to load departments.");
    } finally {
      setDeptLoading(false);
    }
  }

  useEffect(() => {
    loadUsers();
    loadDepartments();
    getEmailStatus().then((s) => setMailReady(Boolean(s?.configured))).catch(() => setMailReady(false));
  }, []);

  const DEPARTMENTS = departments.map((d) => d.name);

  // An agent whose department was removed keeps it until moved: show it, marked.
  function departmentOptions(current) {
    const names = current && !DEPARTMENTS.includes(current) ? [current, ...DEPARTMENTS] : DEPARTMENTS;
    return names.map((d) => (
      <option key={d} value={d}>{DEPARTMENTS.includes(d) ? d : `${d} (removed)`}</option>
    ));
  }

  async function run(id, action, message) {
    setError("");
    setSuccess("");
    setUpdatingId(id);
    try {
      const res = await action();
      setSuccess(res?.message || message);
      await loadUsers();
      await loadDepartments();
    } catch (err) {
      setError(err.message || "Something went wrong. Please try again.");
    } finally {
      setUpdatingId(null);
    }
  }

  function handleRoleChange(id, newRole) {
    run(id, () => updateUserRole(id, newRole),
      newRole === "agent" ? "Role updated. Now choose the department this agent works for." : "Role updated.");
  }

  function handleAvailability(u) {
    const next = !u.available;
    run(u.id, () => updateUserAvailability(u.id, next),
      next ? `${u.username} is available and gets new issues again.`
        : `${u.username} is unavailable: no new issues go to them automatically.`);
  }

  function handleDepartmentChange(id, newDepartment) {
    if (newDepartment) run(id, () => updateUserDepartment(id, newDepartment), "Department updated.");
  }

  async function handleDelete(u) {
    const confirmed = window.confirm(
      `Delete user "${u.username}"?\n\n` +
      "They will no longer be able to sign in, and this cannot be undone from here. " +
      "Issues they reported and their history are kept, any issues assigned to them " +
      "become unassigned, and the username cannot be used for a new account."
    );
    if (!confirmed) return;
    setDeletingId(u.id);
    await run(u.id, () => deleteUser(u.id), `User ${u.username} deleted.`);
    setDeletingId(null);
  }

  const closeDialog = useCallback(() => setDialog(null), []);
  async function onSaved(message) {
    setError("");
    setSuccess(message);
    await loadUsers();
    await loadDepartments();
  }

  const count = (r) => users.filter((u) => u.role === r).length;

  // Managers first, then agents (by department), then employees; each by name.
  const q = query.trim().toLowerCase();
  const shown = users
    .filter((u) => roleFilter === "all" || u.role === roleFilter)
    .filter((u) => !q || [u.username, u.role, u.department, u.email, u.mobile]
      .some((v) => (v || "").toLowerCase().includes(q)))
    .sort((a, b) => (ROLE_ORDER[a.role] ?? 9) - (ROLE_ORDER[b.role] ?? 9)
      || (a.department || "").localeCompare(b.department || "")
      || a.username.localeCompare(b.username));

  return (
    <div className="admin-page">
      <header className="admin-header">
        <div>
          <h1>Admin</h1>
          <p className="admin-sub">
            {view === "users" ? "Who can sign in, and what they can do."
              : view === "sla" ? "How fast issues must be answered and fixed. How well that is going is in Analytics."
              : view === "common" ? "When the same problem reported by many people becomes a common issue."
              : "Where issues are sent, and who works them."}
          </p>
        </div>
        <div className="admin-switch" role="group" aria-label="Show">
          <button type="button" aria-pressed={view === "users"} onClick={() => setView("users")}>
            <Icon name="users" size={15} /> Users
          </button>
          <button type="button" aria-pressed={view === "departments"} onClick={() => setView("departments")}>
            <Icon name="building" size={15} /> Departments
          </button>
          <button type="button" aria-pressed={view === "sla"} onClick={() => setView("sla")}>
            <Icon name="clock" size={15} /> SLA
          </button>
          <button type="button" aria-pressed={view === "common"} onClick={() => setView("common")}>
            <Icon name="layers" size={15} /> Common issues
          </button>
        </div>
      </header>

      {view === "sla" ? <SlaAdmin /> : view === "common" ? <CommonRulesAdmin /> : view === "departments" ? (
        <Departments departments={departments} loading={deptLoading} error={deptError}
          onRefresh={loadDepartments}
          onChanged={async () => { await loadDepartments(); await loadUsers(); }} />
      ) : (
        <>
          {error && <p className="admin-msg admin-err" role="alert">{error}</p>}
          {success && <p className="admin-msg admin-ok" role="status">{success}</p>}

          <div className="admin-tiles" role="group" aria-label="Show users by role">
            {ROLE_FILTERS.map(([key, label]) => (
              <button key={key} type="button" className={`admin-tile tone-${key}`} aria-pressed={roleFilter === key}
                onClick={() => setRoleFilter(key)}>
                <span className="admin-tile-label">{label}</span>
                <strong>{key === "all" ? users.length : count(key)}</strong>
              </button>
            ))}
          </div>

          <section className="admin-card">
            <div className="admin-card-head">
              <div className="admin-title">
                <h2>{ROLE_FILTERS.find(([k]) => k === roleFilter)[1]}</h2>
                <span className="admin-counts">
                  {shown.length} shown{roleFilter !== "all" && (
                    <> · <button type="button" className="admin-link" onClick={() => setRoleFilter("all")}>Show all</button></>
                  )}
                </span>
              </div>
              <label className="admin-search">
                <Icon name="search" size={14} />
                <input type="search" placeholder="Search users" value={query}
                  onChange={(e) => setQuery(e.target.value)} aria-label="Search users" />
              </label>
              <button type="button" className="admin-secondary admin-small" onClick={loadUsers} disabled={loading}>
                <Icon name="refresh" size={14} /> Refresh
              </button>
              <button type="button" className="admin-primary admin-small" onClick={() => setDialog({ user: null })}>
                <Icon name="plus" size={15} strokeWidth={2.4} /> Add user
              </button>
            </div>

            {loading && users.length === 0 ? (
              <p className="admin-empty">Loading users…</p>
            ) : users.length === 0 ? (
              <p className="admin-empty">No users found.</p>
            ) : shown.length === 0 ? (
              <p className="admin-empty">No users match{q ? ` “${query}”` : " this filter"}.</p>
            ) : (
              <div className="admin-table-wrap">
                <table className="admin-table">
                  <thead>
                    <tr>
                      <th>User</th>
                      <th>Role</th>
                      <th>Department</th>
                      <th>Availability</th>
                      <th><span className="admin-sr">Actions</span></th>
                    </tr>
                  </thead>
                  <tbody>
                    {shown.map((u) => (
                      <tr key={u.id}>
                        <td>
                          <div className="admin-user">
                            <span className={`admin-avatar tone-${avatarTone(u.username)}`}>
                              {u.username.charAt(0).toUpperCase()}
                            </span>
                            <div className="admin-user-text">
                              <div className="admin-user-name">
                                <strong>{u.username}</strong>
                                {u.username === currentUsername && <span className="admin-you">You</span>}
                              </div>
                              <div className="admin-contact">
                                {u.email || u.mobile ? (
                                  <>
                                    {u.email && <span><Icon name="mail" size={12} /> {u.email}</span>}
                                    {u.mobile && <span><Icon name="phone" size={12} /> {u.mobile}</span>}
                                    {u.mobile_problem && (
                                      <span className="admin-mobile-warn" title={u.mobile_problem === "shared"
                                        ? "Another user here has the same mobile number, so WhatsApp can't tell them apart."
                                        : "This doesn't look like a full mobile number, so WhatsApp can't use it."}>
                                        <Icon name="alert" size={12} /> {u.mobile_problem === "shared" ? "Number shared" : "Check number"}
                                      </span>
                                    )}
                                    {u.teams_upn && (
                                      <span title={u.teams_linked ? `Teams: ${u.teams_upn} (linked)` : `Teams: ${u.teams_upn} (not used yet)`}>
                                        Teams{u.teams_linked ? " ✓" : ""}
                                      </span>
                                    )}
                                  </>
                                ) : (
                                  <span className="admin-missing">No contact details</span>
                                )}
                              </div>
                            </div>
                          </div>
                        </td>

                        <td>
                          <select className={`admin-quiet admin-role role-${u.role}`} value={u.role} disabled={updatingId === u.id}
                            onChange={(e) => handleRoleChange(u.id, e.target.value)} aria-label={`Role for ${u.username}`}>
                            {Object.entries(ROLE_LABEL).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                          </select>
                        </td>

                        <td>
                          {u.role === "agent" ? (
                            <select
                              className={u.department ? "admin-quiet" : "admin-quiet admin-needs"}
                              value={u.department || ""}
                              disabled={updatingId === u.id}
                              onChange={(e) => handleDepartmentChange(u.id, e.target.value)}
                              aria-label={`Department for ${u.username}`}
                            >
                              {!u.department && <option value="">Choose department</option>}
                              {departmentOptions(u.department)}
                            </select>
                          ) : (
                            <span className="admin-dim">—</span>
                          )}
                        </td>

                        <td>
                          {u.role === "agent" ? (
                            <button type="button" role="switch" aria-checked={!!u.available}
                              className={`admin-avail ${u.available ? "on" : "off"}`}
                              disabled={updatingId === u.id} onClick={() => handleAvailability(u)}
                              title={u.available ? "Gets new issues automatically. Click to mark unavailable."
                                : "Gets no new issues automatically. Click to mark available."}>
                              <span className="admin-avail-dot" />
                              {u.available ? "Available" : "Unavailable"}
                            </button>
                          ) : (
                            <span className="admin-dim">—</span>
                          )}
                        </td>

                        <td className="admin-actions">
                          <button type="button" className="admin-row-btn" onClick={() => setDialog({ user: u })}
                            aria-label={`Edit ${u.username}`} title={`Edit ${u.username}`}>
                            <Icon name="edit" size={15} />
                          </button>
                          {u.username !== currentUsername && (
                            <button type="button" className="admin-row-btn admin-delete" onClick={() => handleDelete(u)}
                              disabled={deletingId !== null} aria-label={`Delete user ${u.username}`}
                              title={`Delete ${u.username}`}>
                              {deletingId === u.id ? "…" : <Icon name="trash" size={15} />}
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          {dialog && (
            <UserDialog key={dialog.user?.id ?? "new"} editing={dialog.user} departments={DEPARTMENTS}
              mailReady={mailReady} onClose={closeDialog} onSaved={onSaved} />
          )}
        </>
      )}
    </div>
  );
}
