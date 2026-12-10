
import { useEffect, useState } from "react";
import { getAgentAnalytics } from "./api";

export default function AgentPerformance() {
  const [data, setData] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  async function loadData() {
    try {
      setLoading(true);
      setError("");

      const response = await getAgentAnalytics();
      setData(response.agents || []);
    } catch (err) {
      setError(
        err?.response?.data?.detail ||
        "Unable to load agent performance."
      );
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadData();
  }, []);

  const totals = data.reduce(
    (result, agent) => ({
      assigned: result.assigned + Number(agent.assigned_issues || 0),
      resolved: result.resolved + Number(agent.resolved_issues || 0),
      pending: result.pending + Number(agent.pending_issues || 0),
    }),
    { assigned: 0, resolved: 0, pending: 0 }
  );

  if (loading) {
    return (
      <section className="agent-performance-card">
        Loading agent performance...
      </section>
    );
  }

  if (error) {
    return (
      <section className="agent-performance-card">
        <p>{error}</p>
        <button onClick={loadData}>Retry</button>
      </section>
    );
  }

  return (
    <section className="agent-performance-card">
      <div className="agent-performance-heading">
        <div>
          <h2>Agent Performance</h2>
          <p>
            Individual workload and issue resolution statistics.
          </p>
        </div>

        <button onClick={loadData}>↻ Refresh</button>
      </div>

      <div className="agent-performance-summary">
        <div>
          <span>Total Assigned</span>
          <strong>{totals.assigned}</strong>
        </div>

        <div>
          <span>Total Resolved</span>
          <strong>{totals.resolved}</strong>
        </div>

        <div>
          <span>Currently Pending</span>
          <strong>{totals.pending}</strong>
        </div>
      </div>

      {data.length === 0 ? (
        <div className="agent-performance-empty">
          No agents found.
        </div>
      ) : (
        <div className="agent-performance-table-wrap">
          <table className="agent-performance-table">
            <thead>
              <tr>
                <th>Agent</th>
                <th>Assigned</th>
                <th>Resolved</th>
                <th>Pending</th>
                <th>Resolution Rate</th>
              </tr>
            </thead>

            <tbody>
              {data.map((agent) => (
                <tr key={agent.username}>
                  <td>
                    <div className="agent-performance-name">
                      <span>
                        {agent.username.charAt(0).toUpperCase()}
                      </span>
                      <strong>{agent.username}</strong>
                    </div>
                  </td>

                  <td>{agent.assigned_issues}</td>

                  <td className="agent-resolved">
                    {agent.resolved_issues}
                  </td>

                  <td className="agent-pending">
                    {agent.pending_issues}
                  </td>

                  <td>
                    <div className="agent-rate-cell">
                      <strong>{agent.resolution_rate}%</strong>
                      <div className="agent-rate-track">
                        <div
                          style={{
                            width: `${Math.min(
                              100,
                              Math.max(0, agent.resolution_rate)
                            )}%`,
                          }}
                        />
                      </div>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
