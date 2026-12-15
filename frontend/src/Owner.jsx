import { useCallback, useEffect, useState } from "react";
import {
  getOwnerRequests, getOwnerCompanies, addOwnerCompany, updateOwnerCompany, deleteOwnerCompany,
  addCompanyManager, deleteOwnerManager,
} from "./api";
import { PasswordResult } from "./Admin";
import Icon from "./Icons";
import { formatDateTime } from "./dates";
import "./Admin.css";
import "./Owner.css";

const MOBILE_PATTERN = "\\s*\\+?[0-9][0-9 \\-]{5,20}[0-9]\\s*";

// A username suggestion from an email: "priya.sharma@acme.com" -> "priya.sharma"
const fromEmail = (email) => (email || "").split("@")[0].replace(/[^A-Za-z0-9_.-]/g, "").slice(0, 50);

/* The application owner: the companies using the app, their managers, and the access-request log. */
export default function Owner() {
  const [view, setView] = useState("companies");
  const [requests, setRequests] = useState([]);
  const [companies, setCompanies] = useState([]);
  const [error, setError] = useState("");
  const [form, setForm] = useState(null);   // { mode: "company" | "manager", ... }
  const [result, setResult] = useState(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => Promise.all([getOwnerRequests(), getOwnerCompanies()])
    .then(([r, c]) => { setRequests(r); setCompanies(c); setError(""); })
    .catch((err) => setError(err.message)), []);
  useEffect(() => { load(); }, [load]);

  // A new company with its first manager; from a request, the fields are filled in.
  const newCompany = (req) => {
    setResult(null);
    setForm({ mode: "company", target: "new", name: req?.company || "", username: fromEmail(req?.email),
      email: req?.email || "", mobile: req?.phone || "", request_id: req?.id ?? null, who: req?.full_name });
  };
  const newManager = (company) => {
    setResult(null);
    setForm({ mode: "manager", target: String(company.id), username: "", email: "", mobile: "", request_id: null,
      companyName: company.name });
  };

  async function act(fn, confirmText) {
    if (confirmText && !window.confirm(confirmText)) return;
    setBusy(true);
    setError("");
    try {
      await fn();
      await load();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function submit(e) {
    e.preventDefault();
    setBusy(true);
    setError("");
    const person = { username: form.username.trim(), email: form.email.trim(), mobile: form.mobile.trim(),
      request_id: form.request_id };
    try {
      const res = form.target === "new"
        ? await addOwnerCompany({ name: form.name.trim(), ...person })
        : await addCompanyManager(Number(form.target), person);
      setResult({ ...res, kind: "created" });
      setForm(null);
      setView("companies");
      load();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  const fresh = requests.filter((r) => r.status === "New").length;

  return (
    <div className="admin-page owner-page">
      <header className="admin-header">
        <div>
          <h1>Owner console</h1>
          <p className="admin-sub">
            {view === "companies" ? "Each company works on its own: its managers see only their own people, issues and settings."
              : "Every access request sent from the login page. Nothing is sent until you add a company or manager."}
          </p>
        </div>
        <div className="admin-switch" role="group" aria-label="Show">
          <button type="button" aria-pressed={view === "companies"} onClick={() => setView("companies")}>
            <Icon name="building" size={15} /> Companies
          </button>
          <button type="button" aria-pressed={view === "requests"} onClick={() => setView("requests")}>
            <Icon name="mail" size={15} /> Access requests {fresh > 0 && <span className="owner-badge">{fresh}</span>}
          </button>
        </div>
      </header>

      {error && <p className="owner-error" role="alert">{error}</p>}

      {result && (
        <div className="owner-panel">
          <PasswordResult result={result} onDone={() => setResult(null)} />
        </div>
      )}

      {form && (
        <form className="owner-panel owner-form" onSubmit={submit}>
          <h2>
            {form.mode === "manager" ? `Add a manager to ${form.companyName}`
              : form.who ? `Give ${form.who} access` : "Add a company"}
          </h2>
          {form.mode === "company" && form.request_id && (
            <label className="owner-target">Company
              <select value={form.target} onChange={(e) => setForm({ ...form, target: e.target.value })}>
                <option value="new">New company</option>
                {companies.map((c) => <option key={c.id} value={c.id}>Existing: {c.name}</option>)}
              </select>
            </label>
          )}
          <div className="owner-fields">
            {form.target === "new" && (
              <label>Company name
                <input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required minLength={2} maxLength={120} />
              </label>
            )}
            <label>Manager username
              <input value={form.username} onChange={(e) => setForm({ ...form, username: e.target.value })}
                required minLength={3} maxLength={50} pattern="[A-Za-z0-9_.\-]+" title="Letters, digits, . _ -" />
            </label>
            <label>Email
              <input type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} required maxLength={254} />
            </label>
            <label>Mobile
              <input value={form.mobile} onChange={(e) => setForm({ ...form, mobile: e.target.value })} required
                pattern={MOBILE_PATTERN} title="7 to 15 digits, an optional + at the start" />
            </label>
          </div>
          <p className="owner-hint">
            {form.target === "new" ? "The company starts with the standard departments. " : ""}
            A password is made for the manager, emailed, and shown to you once.
          </p>
          <div className="owner-actions">
            <button type="submit" className="owner-primary" disabled={busy}>
              {busy ? "Adding…" : form.target === "new" ? "Add company and manager" : "Add manager"}
            </button>
            <button type="button" onClick={() => setForm(null)} disabled={busy}>Cancel</button>
          </div>
        </form>
      )}

      {view === "companies" ? (
        <>
          <div className="owner-actions top">
            <button type="button" className="owner-primary" onClick={() => newCompany(null)}><Icon name="plus" size={14} /> Add company</button>
          </div>
          {companies.length === 0 ? <p className="owner-empty">No companies yet.</p> : (
            <div className="owner-companies">
              {companies.map((c) => (
                <section key={c.id} className={`owner-company ${c.active ? "" : "off"}`}>
                  <header>
                    <div>
                      <h3>{c.name}</h3>
                      <p className="muted">
                        {c.users} user{c.users !== 1 ? "s" : ""} · {c.open_issues} open of {c.issues} issue{c.issues !== 1 ? "s" : ""}
                        {" · "}since {formatDateTime(c.created_at)}
                      </p>
                      <p className="muted">
                        Microsoft Teams: {c.teams_tenant_id ? <>connected (tenant <code>{c.teams_tenant_id}</code>)</> : "not connected"}
                      </p>
                    </div>
                    <span className={`owner-status ${c.active ? "done" : "off"}`}>{c.active ? "Active" : "Switched off"}</span>
                  </header>
                  <ul className="owner-managers">
                    {c.managers.length === 0 && <li className="muted">No manager yet.</li>}
                    {c.managers.map((m) => (
                      <li key={m.id}>
                        <Icon name="users" size={14} />
                        <strong>{m.username}</strong>
                        <span className="muted">{m.email || "–"}{m.mobile ? ` · ${m.mobile}` : ""}</span>
                        <button type="button" className="owner-icon-btn" title={`Delete ${m.username}`} disabled={busy}
                          aria-label={`Delete manager ${m.username}`}
                          onClick={() => act(() => deleteOwnerManager(m.id),
                            `Delete the manager ${m.username} of ${c.name}?\n\nThey can't sign in any more. Their history stays.`)}>
                          <Icon name="trash" size={14} />
                        </button>
                      </li>
                    ))}
                  </ul>
                  <div className="owner-actions">
                    <button type="button" disabled={busy} onClick={() => newManager(c)}><Icon name="plus" size={14} /> Add manager</button>
                    <button type="button" disabled={busy} onClick={() => {
                      const value = window.prompt(
                        `Microsoft 365 tenant ID for ${c.name}\n\nOnly people from this Microsoft organisation can use the Teams bot `
                        + "for this company. Leave empty to disconnect.", c.teams_tenant_id || "");
                      if (value !== null) act(() => updateOwnerCompany(c.id, { teams_tenant_id: value.trim() || null }));
                    }}>
                      {c.teams_tenant_id ? "Change Teams tenant" : "Connect Teams"}
                    </button>
                    <button type="button" disabled={busy} onClick={() => act(() => updateOwnerCompany(c.id, { active: !c.active }),
                      c.active ? `Switch ${c.name} off?\n\nNobody in this company can sign in until you switch it on again. Nothing is deleted.` : null)}>
                      {c.active ? "Switch off" : "Switch on"}
                    </button>
                    <button type="button" className="owner-danger" disabled={busy}
                      onClick={() => act(() => deleteOwnerCompany(c.id),
                        `Delete the company ${c.name}?\n\nIt disappears from this list and nobody in it can sign in any more. `
                        + `Its ${c.users} users and ${c.issues} issues stay stored but can't be reached from the app.`)}>
                      <Icon name="trash" size={14} /> Delete company
                    </button>
                  </div>
                </section>
              ))}
            </div>
          )}
        </>
      ) : (
        <div className="owner-table-wrap">
          {requests.length === 0 ? <p className="owner-empty">No access requests yet.</p> : (
            <table className="owner-table">
              <thead>
                <tr><th>#</th><th>Received</th><th>Who</th><th>Company</th><th>Contact</th><th>What they need</th><th>Status</th><th /></tr>
              </thead>
              <tbody>
                {requests.map((r) => (
                  <tr key={r.id}>
                    <td>{r.id}</td>
                    <td className="nowrap">{formatDateTime(r.created_at)}</td>
                    <td><strong>{r.full_name}</strong>{r.job_title && <div className="muted">{r.job_title}</div>}</td>
                    <td>{r.company}</td>
                    <td><div>{r.email}</div>{r.phone && <div className="muted">{r.phone}</div>}</td>
                    <td className="owner-need">{r.need}</td>
                    <td>
                      <span className={`owner-status ${r.status === "New" ? "new" : "done"}`}>{r.status}</span>
                      {r.created_username && (
                        <div className="muted">as {r.created_username}{r.company_name ? ` in ${r.company_name}` : ""} by {r.handled_by}</div>
                      )}
                    </td>
                    <td>{r.status === "New" && <button type="button" className="owner-small" onClick={() => newCompany(r)}>Give access</button>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}
    </div>
  );
}
