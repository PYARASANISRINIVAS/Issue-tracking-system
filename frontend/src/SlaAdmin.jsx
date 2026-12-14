import { useCallback, useEffect, useState } from "react";
import { getSlaTargets, saveSlaTargets } from "./api";
import "./SlaBadge.css";

const ORDER = ["Urgent", "High", "Medium", "Low"];
const hours = (m) => Math.round((m / 60) * 100) / 100;

/* Admin > SLA: edit the targets per priority. How well they are met is in Analytics > SLA. */
export default function SlaAdmin() {
  const [rows, setRows] = useState([]);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState({ ok: "", err: "" });

  const load = useCallback(async () => {
    try {
      const t = await getSlaTargets();
      t.sort((a, b) => ORDER.indexOf(a.priority) - ORDER.indexOf(b.priority));
      setRows(t.map((x) => ({ ...x, response_h: hours(x.response_minutes), resolve_h: hours(x.resolve_minutes) })));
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

    </div>
  );
}
