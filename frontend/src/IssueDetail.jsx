
import { useEffect, useState, useCallback } from "react";
import { useParams, useNavigate, useSearchParams } from "react-router-dom";
import IssueChat from "./IssueChat";
import Icon from "./Icons";
import {
  getIssue,
  getActivity,
  getRole,
  getUser,
  updateStatus,
  reopenIssue,
  withdrawIssue,
  confirmIssue,
  routeIssue,
  assignIssue,
  getAssignees,
  getTaxonomy,
  getIssueContext,
} from "./api";
import AgentInsights, { IntakeChat } from "./AgentInsights";
import ResolveChat from "./ResolveChat";
import IssueOverview from "./IssueOverview";
import IssueImages from "./IssueImages";
import Modal from "./Modal";
import "./IssueDetail.css";



export default function IssueDetail() {
  const { id } = useParams();
  const navigate = useNavigate();

  const role = getRole();
  const user = getUser();

  const [issue, setIssue] = useState(null);
  const [activity, setActivity] = useState([]);

  const [resolving, setResolving] = useState(false);       // resolution chat open
  const [statusNotice, setStatusNotice] = useState(null);  // {ok, text} shown in Agent Actions
  const [assignee, setAssignee] = useState("");
  const [dept, setDept] = useState("");
  const [popup, setPopup] = useState(null);   // "route"
  const [ctx, setCtx] = useState(null);         // requester and assistant-chat details (agents, managers)
  const [ctxError, setCtxError] = useState("");
  const closePopup = useCallback(() => setPopup(null), []);

  const [loading, setLoading] = useState(true);

  // Requester and assistant-chat details, for agents and managers.
  const issueId = issue?.id, issueStatus = issue?.status, issuePriority = issue?.priority;
  useEffect(() => {
    if (!issueId || (role !== "agent" && role !== "manager")) return;
    let alive = true;
    getIssueContext(issueId)
      .then((c) => { if (alive) { setCtx(c); setCtxError(""); } })
      .catch((e) => { if (alive) setCtxError(e.message || "Couldn't load requester details."); });
    return () => { alive = false; };
  }, [issueId, issueStatus, issuePriority, role]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");

  const load = useCallback(async () => {
    try {
      const [issueData, activityData] = await Promise.all([getIssue(id), getActivity(id)]);

      setIssue(issueData?.issue || issueData);
      setActivity(Array.isArray(activityData) ? activityData : []);
      setError("");
    } catch (err) {
      setError(
        err?.response?.data?.detail ||
        "Unable to load issue details. Please try again."
      );
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    load();
  }, [load]);

  // Agents of the issue's department, for the Assign list.
  const [assignees, setAssignees] = useState([]);
  const issueDepartment = issue?.department;
  useEffect(() => {
    if ((role !== "agent" && role !== "manager") || !issueDepartment) return;
    let live = true;
    getAssignees(id)
      .then((names) => { if (live) setAssignees(Array.isArray(names) ? names : []); })
      .catch(() => { if (live) setAssignees([]); });
    return () => { live = false; };
  }, [id, role, issueDepartment]);

  // Departments an agent can send the issue to: the ones switched on right now.
  const [depts, setDepts] = useState([]);
  useEffect(() => {
    if (role !== "agent" && role !== "manager") return;
    let live = true;
    getTaxonomy()
      .then((t) => { if (live) setDepts(Object.keys(t?.departments || {})); })
      .catch(() => { if (live) setDepts([]); });
    return () => { live = false; };
  }, [role]);

  // Routing hands the issue to another department's queue, so this agent
  // can no longer open it: go back to the list with a message.
  async function routeTo(department) {
    try {
      setBusy(true);
      setError("");
      setSuccess("");
      await routeIssue(id, department);
      navigate("/issues", {
        replace: true,
        state: { notice: `Issue #${id} was sent to ${department}. It is now in their queue.` },
      });
    } catch (err) {
      setError(err?.message || "Unable to route the issue.");
      setBusy(false);
    }
  }

  const isRequester = issue?.raised_by === user?.username;
  // Chat with the other side; a "new message" notification opens it with ?chat=1.
  const [searchParams] = useSearchParams();
  const [chatOpen, setChatOpen] = useState(() => searchParams.get("chat") === "1");
  const chatButton = (
    <button type="button" className="ic-open-btn" onClick={() => setChatOpen(true)}>
      <Icon name="chat" size={14} /> {isRequester ? `Chat with ${issue?.department} team` : `Chat with ${issue?.raised_by}`}
    </button>
  );

  async function runAction(action, successMessage = "Action completed successfully.") {
    try {
      setBusy(true);
      setError("");
      setSuccess("");

      await action();
      await load();

      setSuccess(successMessage);
    } catch (err) {
      setError(
        err?.response?.data?.detail ||
        err?.message ||
        "Action failed. Please try again."
      );
    } finally {
      setBusy(false);
    }
  }

  // Status changes report right inside the Agent Actions panel, where the
  // agent clicked, instead of only at the top of the page.
  async function doStatus(status, resolutionNote = null) {
    try {
      setBusy(true);
      setStatusNotice(null);
      await updateStatus(id, status, resolutionNote);
      await load();
      setResolving(false);
      setStatusNotice({
        ok: true,
        text: status === "Resolved"
          ? "Issue resolved. The employee can now confirm it or reopen it."
          : `Status changed to ${status}.`,
      });
    } catch (err) {
      setStatusNotice({ ok: false, text: err?.message || "Could not update the status. Please try again." });
    } finally {
      setBusy(false);
    }
  }

  if (loading) {
    return (
      <div className="detail-state-page">
        <div className="detail-loading-card">
          <div className="detail-spinner"></div>
          <strong>Loading issue details</strong>
          <span>Please wait while we retrieve the issue information.</span>
        </div>
      </div>
    );
  }

  if (!issue) {
    return (
      <div className="detail-state-page">
        <div className="detail-loading-card detail-not-found">
          <div className="detail-not-found-icon">!</div>
          <h2>Issue not found</h2>
          <p>
            {error ||
              "This issue may have been deleted or you may not have permission to access it."}
          </p>
        </div>
      </div>
    );
  }

  const currentStatus = issue.status || "Open";

  return (
    <div className="issue-detail-page">

      {error && (
        <div className="detail-alert detail-alert-error" role="alert">
          <span>!</span>
          {error}
        </div>
      )}

      {success && (
        <div className="detail-alert detail-alert-success" role="status">
          <span>✓</span>
          {success}
        </div>
      )}

      {/* ISSUE OVERVIEW */}
      <IssueOverview
        issue={issue}
        activity={activity}
        role={role}
        currentUser={user?.username}
        source={ctx?.intake ? <IntakeChat intake={ctx.intake} priority={issue.priority} /> : null}
      />

      {/* IMAGES THE EMPLOYEE SENT (if any) */}
      <IssueImages issueId={issue.id} />

      {/* HISTORY, AI HINTS, COMPANY RECORDS */}
      {(role === "agent" || role === "manager") && (
        <AgentInsights
          key={issue.id}
          issue={issue}
          ctx={ctx}
          error={ctxError}
          canRoute={role === "agent" || role === "manager"}
          onRoute={routeTo}
        />
      )}

      {/* AGENT AND MANAGER ACTIONS (managers, the heads, can act on any issue) */}
      {(role === "agent" || role === "manager") && (
        <section className="detail-card">
          <div className="ic-title-row"><h2 className="detail-title">Actions</h2>{chatButton}</div>

          <div className="agent-action-group">
            {statusNotice && (
              <div className={`status-notice ${statusNotice.ok ? "ok" : "err"}`} role="status">
                <span>{statusNotice.ok ? "✓" : "!"}</span>
                {statusNotice.text}
              </div>
            )}

            {role === "manager" && !["Closed", "Withdrawn"].includes(currentStatus) && (
              <p className="action-description">
                {issue.assigned_to
                  ? <>Assigned to <strong>{issue.assigned_to}</strong>. As a manager you can act on it, reassign it or send it to another department.</>
                  : <>Not assigned yet. Assign it to an agent, or act on it yourself.</>}
              </p>
            )}
            {["Closed", "Withdrawn"].includes(currentStatus) ? (
              <p className="action-description">
                This issue is {currentStatus.toLowerCase()}; there is nothing left to do.
              </p>
            ) : currentStatus === "Resolved" ? (
              <p className="action-description">
                Resolved. Waiting for the employee to confirm the fix, or reopen it if it isn't fixed.
              </p>
            ) : role === "agent" && issue.assigned_to && issue.assigned_to !== user?.username ? (
              <p className="action-description">
                Assigned to <strong>{issue.assigned_to}</strong>. Only they can acknowledge, work on or
                resolve it. You can assign it to someone else or send it to another department.
              </p>
            ) : (
              <>
                {!resolving && (
                  <div className="detail-action-row">
                    {["Open", "Reopened"].includes(currentStatus) && (
                      <button
                        className="action-secondary"
                        disabled={busy}
                        onClick={() => doStatus("Acknowledged")}
                      >
                        Acknowledge
                      </button>
                    )}

                    {currentStatus !== "Working" && (
                      <button
                        className="action-secondary"
                        disabled={busy}
                        onClick={() => doStatus("Working")}
                      >
                        Start working
                      </button>
                    )}

                    <button
                      className="action-primary"
                      disabled={busy}
                      onClick={() => { setStatusNotice(null); setResolving(true); }}
                    >
                      Resolve
                    </button>
                  </div>
                )}

                {resolving && (
                  <ResolveChat
                    issueId={id}
                    busy={busy}
                    onCancel={() => setResolving(false)}
                    onResolve={(text) => doStatus("Resolved", text)}
                  />
                )}
              </>
            )}
          </div>

          <div className="detail-action-row detail-action-secondary">
            <div className="detail-inline-form">
              <select
                value={assignee}
                onChange={(event) => setAssignee(event.target.value)}
                aria-label="Assign to"
              >
                <option value="">Assign to…</option>
                {assignees.map((name) => (
                  <option key={name} value={name}>
                    {name === user?.username ? `${name} (me)` : name}
                  </option>
                ))}
              </select>

              <button
                className="action-secondary"
                disabled={busy || !assignee}
                onClick={() =>
                  runAction(
                    () => assignIssue(id, assignee),
                    "Issue assigned."
                  )
                }
              >
                Assign
              </button>
            </div>

            <button type="button" className="detail-link-btn" onClick={() => setPopup("route")}>
              Send to another department
            </button>
          </div>
        </section>
      )}

      {popup === "route" && (
        <Modal title="Send to another department" onClose={closePopup}>
          <p className="detail-pop-text">
            The issue leaves the {issue.department} queue and goes to the other department's agents.
          </p>
          <div className="detail-inline-form">
            <select value={dept} onChange={(event) => setDept(event.target.value)} aria-label="Department">
              <option value="">Choose department</option>
              {depts.filter((d) => d !== issue.department).map((department) => (
                <option key={department} value={department}>{department}</option>
              ))}
            </select>
            <button className="action-primary" disabled={busy || !dept} onClick={() => routeTo(dept)}>
              Send
            </button>
          </div>
        </Modal>
      )}

      {/* REQUESTER ACTIONS */}
      {isRequester && (
        <section className="detail-card requester-card">
          <div className="ic-title-row"><h2 className="detail-title">Actions</h2>{chatButton}</div>

          <div className="detail-action-buttons">
            {["Open", "Acknowledged", "Working", "Reopened"].includes(
              issue.status
            ) && (
              <button
                className="action-danger"
                disabled={busy}
                onClick={() =>
                  runAction(
                    () => withdrawIssue(id),
                    "Issue withdrawn successfully."
                  )
                }
              >
                Withdraw
              </button>
            )}

            {issue.status === "Resolved" && (
              <button
                className="action-primary"
                disabled={busy}
                onClick={() =>
                  runAction(
                    () => confirmIssue(id),
                    "Resolution confirmed successfully."
                  )
                }
              >
                Confirm fixed
              </button>
            )}

            {["Resolved", "Closed"].includes(issue.status) && (
              <button
                className="action-secondary"
                disabled={busy}
                onClick={() =>
                  runAction(
                    () => reopenIssue(id),
                    "Issue reopened successfully."
                  )
                }
              >
                Reopen
              </button>
            )}

            {!["Open", "Acknowledged", "Working", "Reopened", "Resolved", "Closed"].includes(
              issue.status
            ) && (
              <p className="detail-no-actions">
                No actions are currently available for this issue.
              </p>
            )}
          </div>
        </section>
      )}

      {chatOpen && (isRequester || role === "agent" || role === "manager") && (
        <IssueChat
          issueId={id}
          title={isRequester ? `${issue.department} team` : `Chat with ${issue.raised_by}`}
          subtitle={`#${issue.id} ${issue.title}`}
          closed={["Closed", "Withdrawn"].includes(issue.status)}
          onClose={() => setChatOpen(false)}
        />
      )}

      {busy && (
        <div className="detail-busy-indicator">
          <div className="detail-spinner"></div>
          Processing your request...
        </div>
      )}
    </div>
  );
}
