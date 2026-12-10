import { useEffect, useState } from "react";
import { getUsers, createUser, updateUserRole, updateUserDepartment, deleteUser, getUser, getDepartments } from "./api";
import Departments from "./Departments";
import Icon from "./Icons";
import "./Admin.css";

const ROLE_LABEL = { employee: "Employee", agent: "Agent", manager: "Manager" };

export default function Admin() {
  const [view, setView] = useState("users");   // "users" | "departments"
  const [departments, setDepartments] = useState([]);   // [{name, agents, open_issues}]
  const [deptLoading, setDeptLoading] = useState(true);
  const [deptError, setDeptError] = useState("");
  const [users, setUsers] = useState([]);
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [role, setRole] = useState("employee");
  const [department, setDepartment] = useState("");

  const [loading, setLoading] = useState(true);
  const [adding, setAdding] = useState(false);
  const [updatingId, setUpdatingId] = useState(null);
  const [deletingId, setDeletingId] = useState(null);

  const currentUsername = getUser()?.username;

  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");

  async function loadUsers() {
    try {
      setLoading(true);
      const data = await getUsers();
      setUsers(data);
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
  }, []);

  const DEPARTMENTS = departments.map((d) => d.name);

  // An agent whose department was removed keeps it until moved: show it, marked.
  function departmentOptions(current) {
    const names = current && !DEPARTMENTS.includes(current) ? [current, ...DEPARTMENTS] : DEPARTMENTS;
    return names.map((d) => (
      <option key={d} value={d}>{DEPARTMENTS.includes(d) ? d : `${d} (removed)`}</option>
    ));
  }

  async function handleAddUser(e) {
    e.preventDefault();

    setError("");
    setSuccess("");
    setAdding(true);

    try {
      await createUser({ username, password, role, department: role === "agent" ? department : null });

      setUsername("");
      setPassword("");
      setRole("employee");
      setDepartment("");

      setSuccess("User created.");

      await loadUsers();
      await loadDepartments();   // agent counts
    } catch (err) {
      setError(err.message || "Unable to create user.");
    } finally {
      setAdding(false);
    }
  }

  async function handleRoleChange(id, newRole) {
    setError("");
    setSuccess("");
    setUpdatingId(id);

    try {
      await updateUserRole(id, newRole);

      setSuccess(newRole === "agent"
        ? "Role updated. Now choose the department this agent works for."
        : "Role updated.");

      await loadUsers();
      await loadDepartments();
    } catch (err) {
      setError(err.message || "Unable to update user role.");
    } finally {
      setUpdatingId(null);
    }
  }

  async function handleDepartmentChange(id, newDepartment) {
    if (!newDepartment) return;
    setError("");
    setSuccess("");
    setUpdatingId(id);

    try {
      const res = await updateUserDepartment(id, newDepartment);
      setSuccess(res?.message || "Department updated.");
      await loadUsers();
      await loadDepartments();
    } catch (err) {
      setError(err.message || "Unable to update department.");
    } finally {
      setUpdatingId(null);
    }
  }

  async function handleDelete(u) {
    const confirmed = window.confirm(
      `Delete user "${u.username}"?\n\n` +
      "They will no longer be able to sign in, and this cannot be undone from here. " +
      "Issues they reported and their history are kept, any issues assigned to them " +
      "become unassigned, and the username cannot be used for a new account."
    );
    if (!confirmed) return;

    setError("");
    setSuccess("");
    setDeletingId(u.id);

    try {
      const res = await deleteUser(u.id);
      setSuccess(res?.message || `User ${u.username} deleted.`);
      await loadUsers();
      await loadDepartments();
    } catch (err) {
      setError(err.message || "Unable to delete user.");
    } finally {
      setDeletingId(null);
    }
  }

  const count = (r) => users.filter((u) => u.role === r).length;

  return (
    <div className="admin-page">
      <header className="admin-header">
        <h1>Admin</h1>
        <div className="admin-switch" role="group" aria-label="Show">
          <button type="button" aria-pressed={view === "users"} onClick={() => setView("users")}>Users</button>
          <button type="button" aria-pressed={view === "departments"} onClick={() => setView("departments")}>
            Departments
          </button>
        </div>
      </header>

      {view === "departments" ? (
        <Departments departments={departments} loading={deptLoading} error={deptError}
          onChanged={async () => { await loadDepartments(); await loadUsers(); }} />
      ) : (
        <>
          {error && <p className="admin-msg admin-err" role="alert">{error}</p>}
          {success && <p className="admin-msg admin-ok" role="status">{success}</p>}

          {/* Add user */}
          <section className="admin-card">
            <h2>Add user</h2>
            <form className="admin-add" onSubmit={handleAddUser}>
              <label className="admin-field">
                <span>Username</span>
                <input
                  type="text"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  minLength={3}
                  maxLength={50}
                  pattern="[A-Za-z0-9_.\-]+"
                  title="3–50 characters: letters, numbers, dot, underscore or hyphen"
                  required
                />
              </label>

              <label className="admin-field">
                <span>Password</span>
                <input
                  type="password"
                  placeholder="At least 8 characters"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  autoComplete="new-password"
                  minLength={8}
                  required
                />
              </label>

              <label className="admin-field">
                <span>Role</span>
                <select id="new-role" value={role} onChange={(e) => setRole(e.target.value)}>
                  <option value="employee">Employee</option>
                  <option value="agent">Agent</option>
                  <option value="manager">Manager</option>
                </select>
              </label>

              {role === "agent" && (
                <label className="admin-field">
                  <span>Department</span>
                  <select
                    id="new-department"
                    value={department}
                    onChange={(e) => setDepartment(e.target.value)}
                    required
                  >
                    <option value="">Choose</option>
                    {DEPARTMENTS.map((d) => <option key={d} value={d}>{d}</option>)}
                  </select>
                </label>
              )}

              <button type="submit" className="admin-primary" disabled={adding}>
                <Icon name="plus" size={15} strokeWidth={2.4} /> {adding ? "Adding…" : "Add"}
              </button>
            </form>
          </section>

          {/* Users */}
          <section className="admin-card">
            <div className="admin-card-head">
              <h2>Users</h2>
              <span className="admin-counts">
                {users.length} total · {count("employee")} employees · {count("agent")} agents · {count("manager")} managers
              </span>
              <button className="admin-icon-btn" onClick={loadUsers} disabled={loading}
                title="Refresh" aria-label="Refresh users">
                <Icon name="refresh" size={15} />
              </button>
            </div>

            {loading && users.length === 0 ? (
              <p className="admin-empty">Loading users…</p>
            ) : users.length === 0 ? (
              <p className="admin-empty">No users found.</p>
            ) : (
              <div className="admin-table-wrap">
                <table className="admin-table">
                  <thead>
                    <tr>
                      <th>User</th>
                      <th>Role</th>
                      <th>Department</th>
                      <th><span className="admin-sr">Actions</span></th>
                    </tr>
                  </thead>
                  <tbody>
                    {users.map((u) => (
                      <tr key={u.id}>
                        <td>
                          <strong>{u.username}</strong>
                          {u.username === currentUsername && <span className="admin-you">You</span>}
                        </td>

                        <td>
                          <select
                            value={u.role}
                            disabled={updatingId === u.id}
                            onChange={(e) => handleRoleChange(u.id, e.target.value)}
                            aria-label={`Role for ${u.username}`}
                          >
                            {Object.entries(ROLE_LABEL).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                          </select>
                        </td>

                        <td>
                          {u.role === "agent" ? (
                            <select
                              className={u.department ? "" : "admin-needs"}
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

                        <td className="admin-actions">
                          {u.username !== currentUsername && (
                            <button
                              type="button"
                              className="admin-delete"
                              onClick={() => handleDelete(u)}
                              disabled={deletingId !== null}
                              aria-label={`Delete user ${u.username}`}
                            >
                              {deletingId === u.id ? "Deleting…" : "Delete"}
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
        </>
      )}
    </div>
  );
}
