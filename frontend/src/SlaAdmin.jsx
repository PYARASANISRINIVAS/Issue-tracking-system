import { useCallback, useEffect, useState } from "react";
import { getSlaTargets, saveSlaTargets, getSlaReport } from "./api";
import SlaBadge from "./SlaBadge";
import "./SlaBadge.css";

const ORDER = ["Urgent", "High", "Medium", "Low"];
const hours = (m) => Math.round((m / 60) * 100) / 100;

function Pct({ value }) {
  if (value === null || value === undefined) return <span className="sla-note">-</span>;
  const tone = value >= 90 ? "good" : value >= 70 ? "mid" : "bad";
  return <span className={`sla-pct ${tone}`}>{value}%</span>;
}

/* Admin > SLA: edit the targets per priority, see how well they are met, and what is overdue. */
export default function SlaAdmin() {
  const [rows, setRows] = useState([]);
  const [report, setReport] = useState(null);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState({ ok: "", err: "" });

  const load = useCallback(async () => {
    try {
      const [t, r] = await Promise.all([getSlaTargets(), getSlaReport(30)]);
      t.sort((a, b) => ORDER.indexOf(a.priority) - ORDER.indexOf(b.priority));
      setRows(t.map((x) => ({ ...x, response_h: hours(x.response_minutes), resolve_h: hours(x.resolve_minutes) })));
      setReport(r);
    } catch (e) {
      setMsg({ ok: "", err: e.message || "Could not load the SLA." });
    }
  }, []);

  useEffect(() => {
    const t = setTimeout(load, 0);
    return () => clearTimeout(t);
  }, [load]);

  const change = (i, key, value) => setRows((rs) => rs.map((r, k) => (k === i ? { ...r, [key]: value } : r)));

  async function save() {
    setSaving(true);
    setMsg({ ok: "", err: "" });
    try {
      await saveSlaTargets(rows.map((r) => ({
        priority: r.priority,
        response_minutes: Math.round(Number(r.response_h) * 60),
        resolve_minutes: Math.round(Number(r.resolve_h) * 60),
      })));
      setMsg({ ok: "Saved. New targets apply to issues raised from now on.", err: "" });
      await load();
    } catch (e) {
      setMsg({ ok: "", err: e.message || "Could not save." });
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="sla-admin">
      <section className="admin-card">
        <div className="admin-card-head"><div><h2>SLA targets</h2>
          <p className="sla-note">How fast an agent must first respond, and fix the issue, for each priority. Clock runs 24/7.</p></div></div>
        <table className="sla-table">
          <thead><tr><th>Priority</th><th>First response (hours)</th><th>Fix (hours)</th></tr></thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={r.priority}>
                <td><strong>{r.priority}</strong></td>
                <td><input type="number" min="0.1" step="0.25" value={r.response_h}
                  aria-label={`${r.priority} first response in hours`} onChange={(e) => change(i, "response_h", e.target.value)} /></td>
                <td><input type="number" min="0.1" step="0.25" value={r.resolve_h}
                  aria-label={`${r.priority} fix in hours`} onChange={(e) => change(i, "resolve_h", e.target.value)} /></td>
              </tr>
            ))}
          </tbody>
        </table>
        <div className="sla-actions">
          <button type="button" onClick={save} disabled={saving || !rows.length}>{saving ? "Saving…" : "Save targets"}</button>
          {msg.ok && <span className="sla-ok">{msg.ok}</span>}
          {msg.err && <span className="sla-err" role="alert">{msg.err}</span>}
        </div>
      </section>

      {report && (
        <>
          <section className="admin-card">
            <div className="admin-card-head"><div><h2>Overdue now</h2>
              <p className="sla-note">Open issues past a deadline. Their agents and the managers have been notified.</p></div></div>
            {report.overdue.length === 0 ? <p className="sla-note">Nothing is overdue.</p> : (
              <table className="sla-table">
                <thead><tr><th>Issue</th><th>Department</th><th>Priority</th><th>Agent</th><th>SLA</th></tr></thead>
                <tbody>
                  {report.overdue.map((o) => (
                    <tr key={o.id}>
                      <td><a href={`/issues/${o.id}`}>#{o.id} {o.title}</a></td>
                      <td>{o.department}</td><td>{o.priority}</td><td>{o.assigned_to || "Not assigned"}</td>
                      <td><SlaBadge sla={o.sla} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>

          {[["by_department", "SLA met by department"], ["by_agent", "SLA met by agent"]].map(([key, title]) => (
            <section className="admin-card" key={key}>
              <div className="admin-card-head"><div><h2>{title}</h2>
                <p className="sla-note">Issues raised in the last {report.days} days. A deadline missed while still open counts as missed.</p></div></div>
              {report[key].length === 0 ? <p className="sla-note">No issues with an SLA yet.</p> : (
                <table className="sla-table">
                  <thead><tr><th>{key === "by_agent" ? "Agent" : "Department"}</th><th>Issues</th>
                    <th>Response met</th><th>Fix met</th><th>Overdue now</th></tr></thead>
                  <tbody>
                    {report[key].map((g) => (
                      <tr key={g.name}>
                        <td><strong>{g.name}</strong></td><td>{g.issues}</td>
                        <td><Pct value={g.response_pct} /></td><td><Pct value={g.resolve_pct} /></td><td>{g.overdue}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </section>
          ))}
        </>
      )}
    </div>
  );
}
