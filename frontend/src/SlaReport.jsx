import { useEffect, useState } from "react";
import { getSlaReport } from "./api";
import SlaBadge from "./SlaBadge";
import "./SlaBadge.css";

function Pct({ value }) {
  if (value === null || value === undefined) return <span className="sla-note">-</span>;
  const tone = value >= 90 ? "good" : value >= 70 ? "mid" : "bad";
  return <span className={`sla-pct ${tone}`}>{value}%</span>;
}

/* Analytics > SLA (managers): what is overdue now, and SLA met by department and by agent. */
export default function SlaReport() {
  const [report, setReport] = useState(null);
  const [err, setErr] = useState("");

  useEffect(() => {
    let live = true;
    getSlaReport(30).then((r) => { if (live) setReport(r); })
      .catch((e) => { if (live) setErr(e.message || "Could not load the SLA report."); });
    return () => { live = false; };
  }, []);

  if (err) return <p className="sla-err" role="alert">{err}</p>;
  if (!report) return <p className="sla-note">Loading…</p>;
  return (
    <div className="sla-report">
          <section className="an-card sla-card">
            <div className="sla-card-head"><h3>Overdue now</h3>
              <p className="sla-note">Open issues past a deadline. Their agents and the managers have been notified.</p></div>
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
            <section className="an-card sla-card" key={key}>
              <div className="sla-card-head"><h3>{title}</h3>
                <p className="sla-note">Issues raised in the last {report.days} days. A deadline missed while still open counts as missed.</p></div>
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
    </div>
  );
}
