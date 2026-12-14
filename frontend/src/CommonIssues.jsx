import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { getCommonIssues, getCommonAlertDraft, raiseCommonAlert, closeCommonIssue, getTaxonomy, getUser } from "./api";
import Modal from "./Modal";
import { inputToIso } from "./time";
import Icon from "./Icons";
import { formatDateTime } from "./dates";
import "./AllIssues.css";
import "./CommonIssues.css";

/* Common issues: the same sub-category reported many times in a short time. Agents see their
   department's, managers see every department. The team was notified when each one started. */
export default function CommonIssues() {
  const user = getUser();
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [alertFor, setAlertFor] = useState(null);   // the common issue being alerted
  const [show, setShow] = useState("open");          // open | closed | all
  const [dept, setDept] = useState("All");           // managers: one department or all
  const [allDepts, setAllDepts] = useState([]);     // every department, for the dropdown

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setItems(await getCommonIssues());
      setError("");
    } catch (err) {
      setError(err.message || "Could not load the common issues.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);   // eslint-disable-line react-hooks/set-state-in-effect
  useEffect(() => {
    let live = true;
    getTaxonomy().then((t) => { if (live) setAllDepts(Object.keys(t.departments || {})); }).catch(() => {});
    return () => { live = false; };
  }, []);

  const isManager = user?.role === "manager";
  // Every department (also ones with no common issues yet), plus any old one that still has some.
  const departments = [...new Set([...allDepts, ...items.map((g) => g.department)])];
  const inView = items.filter((g) => dept === "All" || g.department === dept);
  const counts = { open: inView.filter((g) => g.active).length, closed: inView.filter((g) => !g.active).length, all: inView.length };
  const active = show === "closed" ? [] : inView.filter((g) => g.active);
  const past = show === "open" ? [] : inView.filter((g) => !g.active);

  return (
    <div className="all-issues-page ci-page">
      <div className="issues-page-header">
        <div>
          <h1>Common issues</h1>
          <p className="ci-sub">
            The same problem reported by many people in a short time
            {user?.role === "agent" && user.department ? ` in ${user.department}` : ""}. Fixing the cause once can
            solve all of these reports.
          </p>
        </div>
        <button className="issues-refresh-btn" onClick={load} disabled={loading}>
          <Icon name="refresh" size={15} /> Refresh
        </button>
      </div>

      {error && <p className="ci-error" role="alert">{error}</p>}
      {notice && <p className="ci-notice" role="status">{notice}</p>}
      {!loading && !error && items.length === 0 && (
        <div className="ci-empty">
          <Icon name="check" size={22} />
          <p>No common issues. Nothing is being reported again and again right now.</p>
        </div>
      )}

      {items.length > 0 && (
        <div className="ci-filters">
          <div className="ci-tabs" role="tablist" aria-label="Show">
            {[["open", "Open"], ["closed", "Closed"], ["all", "All"]].map(([k, l]) => (
              <button key={k} type="button" role="tab" aria-selected={show === k} className={show === k ? "on" : ""}
                onClick={() => setShow(k)}>
                {l} <span>{counts[k]}</span>
              </button>
            ))}
          </div>
          {isManager ? (
            <label className="ci-dept">
              <span>Department</span>
              <select value={dept} onChange={(e) => setDept(e.target.value)}>
                <option value="All">All departments</option>
                {departments.map((d) => <option key={d}>{d}</option>)}
              </select>
            </label>
          ) : user?.department && (
            <label className="ci-dept">
              <span>Department</span>
              <select value={user.department} disabled><option>{user.department}</option></select>
            </label>
          )}
        </div>
      )}
      {items.length > 0 && active.length + past.length === 0 && (
        <p className="ci-none">
          {show === "open" ? "No open common issues" : show === "closed" ? "No closed common issues" : "Nothing matches"}
          {dept !== "All" ? ` in ${dept}` : ""}.
        </p>
      )}

      {active.length > 0 && <h2 className="ci-h">Happening now ({active.length})</h2>}
      {active.map((g) => (
        <Group key={g.id} g={g} onAlert={() => { setNotice(""); setAlertFor(g); }}
          onClose={async () => {
            if (!window.confirm(`Close the common issue "${g.sub_category}" in ${g.department}?\n\n`
              + "Its issues stay open with their agents. Only reports raised from now on can start it again.")) return;
            try {
              await closeCommonIssue(g.id);
              setNotice(`"${g.sub_category}" closed.`);
              load();
            } catch (e) {
              setError(e.message || "Could not close it.");
            }
          }} />
      ))}
      {past.length > 0 && <h2 className="ci-h">Closed or ended ({past.length})</h2>}
      {past.map((g) => <Group key={g.id} g={g} />)}

      {alertFor && (
        <AlertForm group={alertFor} onClose={() => setAlertFor(null)}
          onDone={(res) => {
            setAlertFor(null);
            setNotice(`Alert posted. All employees see it, and the assistant mentions it before anyone raises this again.${
              res.emailed ? ` ${res.emailed} ${res.emailed === 1 ? "person who reported it was" : "people who reported it were"} emailed.` : ""}${
              res.emailed && !res.mail_configured ? " (Email isn't set up, so no emails went out.)" : ""}`);
            load();
          }} />
      )}
    </div>
  );
}

/* The department alert for a common issue, filled in; the agent can change it before posting. */
function AlertForm({ group, onClose, onDone }) {
  const [form, setForm] = useState(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  useEffect(() => {
    let live = true;
    getCommonAlertDraft(group.id)
      .then((d) => { if (live) setForm({ title: d.title, message: d.message, ends_at: "", reporters: d.reporters }); })
      .catch((e) => { if (live) setErr(e.message || "Could not prepare the alert."); });
    return () => { live = false; };
  }, [group.id]);

  async function submit(e) {
    e.preventDefault();
    setBusy(true);
    setErr("");
    try {
      onDone(await raiseCommonAlert(group.id, {
        department: group.department, title: form.title.trim(), message: form.message.trim() || null,
        starts_at: null, ends_at: form.ends_at ? inputToIso(form.ends_at) : null,
      }));
    } catch (e2) {
      setErr(e2.message || "Could not post the alert.");
      setBusy(false);
    }
  }

  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));
  return (
    <Modal title={`Raise an alert: ${group.sub_category}`} onClose={onClose}>
      {!form ? <p className="ci-sub">{err || "Preparing the alert…"}</p> : (
        <form className="ci-form" onSubmit={submit}>
          <p className="ci-sub">Filled in from this common issue. Change anything before posting.</p>
          <label><span>Department</span><input value={group.department} disabled /></label>
          <label><span>Title</span>
            <input value={form.title} maxLength={120} required minLength={3} onChange={set("title")} disabled={busy} />
          </label>
          <label><span>Message</span>
            <textarea rows={4} value={form.message} maxLength={1000} onChange={set("message")} disabled={busy} />
          </label>
          <label><span>Ends (optional)</span>
            <input type="datetime-local" value={form.ends_at} onChange={set("ends_at")} disabled={busy} />
          </label>
          <p className="ci-who">
            <Icon name="mail" size={14} /> Every employee gets it in the bell. The {form.reporters} {form.reporters === 1 ? "person" : "people"} who
            reported this also get it by email.
          </p>
          {err && <p className="ci-error" role="alert">{err}</p>}
          <div className="ci-form-actions">
            <button type="button" className="ci-btn ghost" onClick={onClose} disabled={busy}>Cancel</button>
            <button type="submit" className="ci-btn" disabled={busy || form.title.trim().length < 3}>
              <Icon name="alert" size={14} /> {busy ? "Posting…" : "Post alert and email"}
            </button>
          </div>
        </form>
      )}
    </Modal>
  );
}

function Group({ g, onAlert, onClose }) {
  return (
    <section className={`ci-card ${g.active ? "on" : "off"}`}>
      <header className="ci-head">
        <span className="ci-icon"><Icon name="layers" size={18} /></span>
        <div className="ci-title">
          <strong>{g.sub_category}</strong>
          <span>{g.department}{g.category ? ` › ${g.category}` : ""}</span>
        </div>
        <span className={`ci-badge ${g.active ? "on" : "off"}`}>{g.active ? "Happening now" : g.closed_by ? "Closed" : "Ended"}</span>
        {onAlert && (g.alert_active ? (
          <Link className="ci-alerted" to="/alerts"><Icon name="check" size={13} /> Alert posted</Link>
        ) : (
          <button type="button" className="ci-btn" onClick={onAlert}><Icon name="alert" size={14} /> Raise alert</button>
        ))}
        {onClose && (
          <button type="button" className="ci-btn ghost" onClick={onClose} title="End this common issue">
            <Icon name="x" size={14} /> Close
          </button>
        )}
      </header>
      <div className="ci-stats">
        <div><b>{g.total}</b><span>reports</span></div>
        <div><b>{g.open}</b><span>still open</span></div>
        <div><b>{g.people}</b><span>{g.people === 1 ? "person" : "people"}</span></div>
      </div>
      <p className="ci-time">
        Started {formatDateTime(g.started_at)} · last report {formatDateTime(g.last_report_at)}
        {g.ended_at ? ` · ${g.closed_by ? `closed by ${g.closed_by}` : "ended"} ${formatDateTime(g.ended_at)}` : ""}
      </p>
      {g.issues.length > 0 && (
        <ul className="ci-list">
          {g.issues.map((i) => (
            <li key={i.id}>
              <Link to={`/issues/${i.id}`}>#{i.id} {i.title}</Link>
              <span>{i.status} · {i.assigned_to || "Not assigned"} · raised by {i.raised_by}</span>
            </li>
          ))}
        </ul>
      )}
      {g.hidden > 0 && (
        <p className="ci-hidden">{g.hidden} more {g.hidden === 1 ? "report is" : "reports are"} handled by your colleagues.</p>
      )}
    </section>
  );
}
