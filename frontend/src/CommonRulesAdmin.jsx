import { useCallback, useEffect, useState } from "react";
import { getCommonRules, saveCommonRules } from "./api";
import "./SlaBadge.css";

/* Admin > Common issues: for each department, how many different people reporting the same
   sub-category, within how many hours, make a "common issue" (and notify the team). */
export default function CommonRulesAdmin() {
  const [rows, setRows] = useState([]);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState({ ok: "", err: "" });

  const load = useCallback(async () => {
    try {
      setRows(await getCommonRules());
    } catch (e) {
      setMsg({ ok: "", err: e.message || "Could not load the settings." });
    }
  }, []);

  useEffect(() => {
    const t = setTimeout(load, 0);
    return () => clearTimeout(t);
  }, [load]);

  const change = (i, key, value) => setRows((rs) => rs.map((r, k) => (k === i ? { ...r, [key]: value } : r)));

  async function save() {
    const bad = rows.find((r) => !(Number(r.threshold) >= 2 && Number(r.threshold) <= 100)
      || !(Number(r.hours) >= 1 && Number(r.hours) <= 720));
    if (bad) {
      setMsg({ ok: "", err: `${bad.department}: people must be 2 to 100, hours 1 to 720.` });
      return;
    }
    setSaving(true);
    setMsg({ ok: "", err: "" });
    try {
      setRows(await saveCommonRules(rows.map((r) => ({
        department: r.department, threshold: Math.round(Number(r.threshold)),
        hours: Math.round(Number(r.hours)), enabled: !!r.enabled,
      }))));
      setMsg({ ok: "Saved. The new numbers apply to the next issues raised.", err: "" });
    } catch (e) {
      setMsg({ ok: "", err: e.message || "Could not save." });
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="sla-admin">
      <section className="admin-card">
        <div className="admin-card-head"><div><h2>Common issue rules</h2>
          <p className="sla-note">When this many different people report the same sub-category within these hours,
            the department's agents and the managers are notified and it shows in Common issues.</p></div></div>
        <table className="sla-table">
          <thead><tr><th>Department</th><th>On</th><th>Different people</th><th>Within (hours)</th><th /></tr></thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={r.department}>
                <td><strong>{r.department}</strong></td>
                <td><input type="checkbox" checked={!!r.enabled} style={{ width: "auto" }}
                  aria-label={`Check ${r.department} for common issues`} onChange={(e) => change(i, "enabled", e.target.checked)} /></td>
                <td><input type="number" min="2" max="100" step="1" value={r.threshold} disabled={!r.enabled}
                  aria-label={`${r.department}: how many people`} onChange={(e) => change(i, "threshold", e.target.value)} /></td>
                <td><input type="number" min="1" max="720" step="1" value={r.hours} disabled={!r.enabled}
                  aria-label={`${r.department}: within how many hours`} onChange={(e) => change(i, "hours", e.target.value)} /></td>
                <td className="sla-note">
                  {r.enabled ? `${r.threshold} people in ${r.hours} h` : "Off"}{r.custom ? "" : " · default"}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <div className="sla-actions">
          <button type="button" onClick={save} disabled={saving || !rows.length}>{saving ? "Saving…" : "Save rules"}</button>
          {msg.ok && <span className="sla-ok">{msg.ok}</span>}
          {msg.err && <span className="sla-err" role="alert">{msg.err}</span>}
        </div>
      </section>
    </div>
  );
}
