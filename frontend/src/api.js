const API = import.meta.env.VITE_API_URL || "http://localhost:8000";

export function logout() {
  localStorage.removeItem("token");
  localStorage.removeItem("role");
  localStorage.removeItem("department");
}

function decodeToken(t) {
  try {
    // JWTs are base64url-encoded; atob needs standard base64.
    const b64 = t.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
    return JSON.parse(atob(b64));
  } catch {
    return null;
  }
}

// Returns the token only while it's present and unexpired; clears it otherwise.
export function getToken() {
  const t = localStorage.getItem("token");
  if (!t) return null;
  const payload = decodeToken(t);
  if (!payload || (payload.exp && payload.exp * 1000 <= Date.now())) {
    logout();
    return null;
  }
  return t;
}

// The server is the source of truth for roles. The token's role can be stale
// after a manager changes it, so prefer the role last returned by /me.
export function getUser() {
  const t = getToken();
  if (!t) return null;
  const payload = decodeToken(t);
  const role = localStorage.getItem("role") || payload.role;
  // Agents work for one department, set by a manager (null until then).
  const department = localStorage.getItem("department") || null;
  return { ...payload, role, department };
}
export function getRole() { return getUser()?.role || null; }

function authHeaders() {
  return { "Content-Type": "application/json", Authorization: "Bearer " + getToken() };
}

// Turns FastAPI error bodies into a readable message. 422 responses carry
// a list of validation errors rather than a string.
function errorMessage(body, fallback) {
  const d = body?.detail;
  if (typeof d === "string") return d;
  if (Array.isArray(d) && d.length) {
    return d.map((e) => {
      const field = Array.isArray(e.loc) ? e.loc[e.loc.length - 1] : "";
      return field && field !== "body" ? `${field}: ${e.msg}` : e.msg;
    }).join("; ");
  }
  return fallback;
}

export async function login(username, password) {
  const res = await fetch(API + "/login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ username, password }),
  });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    // 403: the company's access is switched off (the message says so); otherwise a wrong password
    throw new Error(res.status === 403 ? errorMessage(body, "Access is switched off.") : "Login failed");
  }
  const data = await res.json();
  localStorage.setItem("token", data.token);
  localStorage.removeItem("role");
  localStorage.removeItem("department");
}

async function req(path, options = {}) {
  const res = await fetch(API + path, { headers: authHeaders(), ...options });
  if (res.status === 401) {
    // Expired, invalid, or the account was deleted: end the session.
    logout();
    if (window.location.pathname !== "/login") window.location.assign("/login");
    throw new Error("Your session has expired. Please sign in again.");
  }
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    const err = new Error(errorMessage(body, "Request failed"));
    err.status = res.status;
    throw err;
  }
  return res.json();
}

// Fetches the current user's role from the server and remembers it.
export async function refreshMe() {
  const me = await req("/me");
  localStorage.setItem("role", me.role);
  if (me.department) localStorage.setItem("department", me.department);
  else localStorage.removeItem("department");
  return me;
}

export const getIssues    = () => req("/issues");
export const getIssue     = (id) => req("/issues/" + id);
export const raiseIssue   = (issue) => req("/issues", { method: "POST", body: JSON.stringify(issue) });
export const updateStatus = (id, status, note) => req(`/issues/${id}/status`, { method: "PUT", body: JSON.stringify({ status, note }) });
export const reopenIssue  = (id) => req(`/issues/${id}/reopen`, { method: "POST" });
export const withdrawIssue= (id) => req(`/issues/${id}/withdraw`, { method: "POST" });
export const confirmIssue = (id) => req(`/issues/${id}/confirm`, { method: "POST" });
export const routeIssue   = (id, department) => req(`/issues/${id}/route`, { method: "PUT", body: JSON.stringify({ department }) });
export const assignIssue  = (id, assigned_to) => req(`/issues/${id}/assign`, { method: "PUT", body: JSON.stringify({ assigned_to }) });
export const getActivity  = (id) => req(`/issues/${id}/activity`);
// Staff only: requester details + what they did with the assistant, and AI hints.
export const getIssueContext = (id) => req(`/issues/${id}/context`);
export const getIssueHints   = (id, refresh = false) => req(`/issues/${id}/hints${refresh ? "?refresh=true" : ""}`);
// Agent only: the assistant interviews the agent, then returns { question } or { summary }.
export const resolutionChat = (id, messages, finish = false) =>
  req(`/issues/${id}/resolution/chat`, { method: "POST", body: JSON.stringify({ messages, finish }) });
export const getComments  = (id) => req(`/issues/${id}/comments`);
export const addComment   = (id, body) => req(`/issues/${id}/comments`, { method: "POST", body: JSON.stringify({ body }) });
export const getUsers     = () => req("/users");
export const getNotifications = () => req("/notifications");
export const getPerson = (username) => req(`/people/${encodeURIComponent(username)}`);
export const changePassword = (current_password, new_password) =>
  req("/me/password", { method: "PUT", body: JSON.stringify({ current_password, new_password }) });
export const markNotificationsRead = (ids = []) =>
  req("/notifications/read", { method: "POST", body: JSON.stringify({ ids }) });
export const createUser   = (u) => req("/users", { method: "POST", body: JSON.stringify(u) });
export const updateUser   = (id, u) => req(`/users/${id}`, { method: "PUT", body: JSON.stringify(u) });
export const resetUserPassword = (id) => req(`/users/${id}/reset-password`, { method: "POST" });
export const getEmailStatus = () => req("/users/email-status");
export const updateUserRole = (id, role, department = null) => req(`/users/${id}/role`, { method: "PUT", body: JSON.stringify({ role, department }) });
export const updateUserAvailability = (id, available) => req(`/users/${id}/availability`, { method: "PUT", body: JSON.stringify({ available }) });
export const updateUserDepartment = (id, department) => req(`/users/${id}/department`, { method: "PUT", body: JSON.stringify({ department }) });
export const getAssignees = (issueId) => req(`/issues/${issueId}/assignees`);
export const deleteUser   = (id) => req(`/users/${id}`, { method: "DELETE" });
export const getAnalytics = () => req("/analytics");
export const getIssueTimings = () => req("/analytics/timings");
export const getTaxonomy  = () => req("/taxonomy");
export const getDepartments   = () => req("/departments");
export const addDepartment    = (name) => req("/departments", { method: "POST", body: JSON.stringify({ name }) });
export const removeDepartment = (name) => req(`/departments/${encodeURIComponent(name)}`, { method: "DELETE" });

// Intake chatbot. Each call returns { thread_id, messages, prompt }.
export const intakeStart  = (text) => req("/intake/start", { method: "POST", body: JSON.stringify({ text }) });
export const intakeReply  = (threadId, body) => req(`/intake/${threadId}/reply`, { method: "POST", body: JSON.stringify(body) });
export const intakeGet    = (threadId) => req(`/intake/${threadId}`);
export const intakeChats  = () => req("/intake/chats");
export const intakeDelete = (threadId) => req(`/intake/${threadId}`, { method: "DELETE" });
export const acknowledgeIssue = (id) => req(`/issues/${id}/acknowledge`, { method: "POST" });// Department alerts ("Wi-Fi will not work today"): agents for their department, managers for any.
export const getAlerts   = () => req("/alerts");
export const createAlert = (a) => req("/alerts", { method: "POST", body: JSON.stringify(a) });
export const updateAlert = (id, a) => req(`/alerts/${id}`, { method: "PUT", body: JSON.stringify(a) });
export const deleteAlert = (id) => req(`/alerts/${id}`, { method: "DELETE" });

// SLA: targets per priority (manager edits) and the met/overdue report.
export const getSlaTargets  = () => req("/sla/targets");
export const saveSlaTargets = (rows) => req("/sla/targets", { method: "PUT", body: JSON.stringify(rows) });
export const getSlaReport   = (days = 30) => req(`/sla/report?days=${days}`);

// Images with an issue: upload first (the file is the body), then send the ids with the issue.
export async function uploadImage(file) {
  const res = await fetch(API + "/uploads", {
    method: "POST", body: file,
    headers: { "Content-Type": file.type, Authorization: "Bearer " + getToken() },
  });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(errorMessage(body, "Could not upload the image."));
  }
  return res.json();
}
export const getCommonIssues = () => req("/common-issues");
export const closeCommonIssue = (id) => req(`/common-issues/${id}/close`, { method: "POST" });
export const getNavCounts = () => req("/nav-counts");
// Department assistant (agents and managers)
export const agentBotMessage = (text, history = [], context_ids = [], from_button = false) =>
  req("/agent-bot/message", {
    method: "POST",
    // tz_offset: minutes east of UTC, so "today" and "dec 12" mean the agent's own days
    // from_button: one of the assistant's own buttons, read without an AI call
    body: JSON.stringify({ text, history, context_ids, from_button, tz_offset: -new Date().getTimezoneOffset() }),
  });
export const agentBotIssue = (id) => req(`/agent-bot/issue/${id}`);
// The agent's saved assistant chats
export const getAgentChats   = () => req("/agent-bot/chats");
export const getAgentChat    = (id) => req(`/agent-bot/chats/${id}`);
export const createAgentChat = (title, data) => req("/agent-bot/chats", { method: "POST", body: JSON.stringify({ title, data }) });
export const saveAgentChat   = (id, title, data) => req(`/agent-bot/chats/${id}`, { method: "PUT", body: JSON.stringify({ title, data }) });
export const deleteAgentChat = (id) => req(`/agent-bot/chats/${id}`, { method: "DELETE" });
export const agentBotRelated = (id) => req(`/agent-bot/related/${id}`);
export const markPageSeen = (page) => req(`/seen/${page}`, { method: "POST" });
export const getDepartmentCategories = (name) => req(`/departments/${encodeURIComponent(name)}/categories`);
export const saveDepartmentCategories = (name, cats) =>
  req(`/departments/${encodeURIComponent(name)}/categories`, { method: "PUT", body: JSON.stringify(cats) });
export const getCommonRules = () => req("/common-issues/rules");
export const saveCommonRules = (rows) => req("/common-issues/rules", { method: "PUT", body: JSON.stringify(rows) });
export const getCommonAlertDraft = (id) => req(`/common-issues/${id}/alert-draft`);
export const raiseCommonAlert = (id, a) => req(`/common-issues/${id}/alert`, { method: "POST", body: JSON.stringify(a) });
export const getIssueAttachments = (id) => req(`/issues/${id}/attachments`);
// The image needs the sign-in header, so it is fetched and shown from a local object URL.
export async function getAttachmentUrl(id) {
  const res = await fetch(API + `/attachments/${id}`, { headers: { Authorization: "Bearer " + getToken() } });
  if (!res.ok) throw new Error("Could not load the image.");
  return URL.createObjectURL(await res.blob());
}

// "Request access" on the login page: no sign-in needed; only logged for the owner.
export async function requestAccess(data) {
  const res = await fetch(API + "/access-requests", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(errorMessage(body, "Couldn't send your request. Please try again."));
  return body;
}
// The application owner (superadmin)
export const getOwnerRequests = () => req("/owner/access-requests");
export const getOwnerManagers = () => req("/owner/managers");
export const getOwnerCompanies = () => req("/owner/companies");
export const addOwnerCompany = (data) => req("/owner/companies", { method: "POST", body: JSON.stringify(data) });
export const updateOwnerCompany = (id, data) => req(`/owner/companies/${id}`, { method: "PUT", body: JSON.stringify(data) });
export const deleteOwnerCompany = (id) => req(`/owner/companies/${id}`, { method: "DELETE" });
export const addCompanyManager = (id, data) => req(`/owner/companies/${id}/managers`, { method: "POST", body: JSON.stringify(data) });
export const deleteOwnerManager = (id) => req(`/owner/managers/${id}`, { method: "DELETE" });
