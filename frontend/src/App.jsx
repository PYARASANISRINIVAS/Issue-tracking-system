import { BrowserRouter, Routes, Route, Navigate } from "react-router-dom";
import { getToken, getRole } from "./api";
import Login from "./Login";
import Layout from "./Layout";
import Dashboard from "./Dashboard";
import AllIssues from "./AllIssues";
import IssueDetail from "./IssueDetail";
import ReportIssue from "./ReportIssue";
import MyReports from "./MyReports";
import Analytics from "./Analytics";
import Admin from "./Admin";
import Profile from "./Profile";
import Alerts from "./Alerts";
import CommonIssues from "./CommonIssues";
import Owner from "./Owner";

const STAFF = ["agent", "manager"];

// Where each role lands when it opens a page it isn't allowed to see.
function homeFor(role) {
  if (role === "superadmin") return "/owner";
  return role === "employee" ? "/report" : "/";
}

function Protected({ children }) {
  return getToken() ? children : <Navigate to="/login" replace />;
}

// UI-level guard only; the backend enforces the same rules on every request.
function RequireRole({ roles, children }) {
  const role = getRole();
  if (!role) return <Navigate to="/login" replace />;
  return roles.includes(role) ? children : <Navigate to={homeFor(role)} replace />;
}

export default function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route path="/login" element={<Login />} />
        <Route path="/" element={<Protected><Layout /></Protected>}>
          <Route index element={<RequireRole roles={STAFF}><Dashboard /></RequireRole>} />
          <Route path="issues" element={<RequireRole roles={STAFF}><AllIssues /></RequireRole>} />
          {/* Employees open their own issues here; the API returns 404 for anyone else's. */}
          <Route path="issues/:id" element={<IssueDetail />} />
          <Route path="report" element={<RequireRole roles={["employee"]}><ReportIssue /></RequireRole>} />
          <Route path="my" element={<RequireRole roles={["employee"]}><MyReports /></RequireRole>} />
          <Route path="analytics" element={<RequireRole roles={STAFF}><Analytics /></RequireRole>} />
          <Route path="admin" element={<RequireRole roles={["manager"]}><Admin /></RequireRole>} />
          <Route path="alerts" element={<Alerts />} />
          <Route path="common" element={<RequireRole roles={STAFF}><CommonIssues /></RequireRole>} />
          <Route path="owner" element={<RequireRole roles={["superadmin"]}><Owner /></RequireRole>} />
          <Route path="profile" element={<Profile />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Route>
      </Routes>
    </BrowserRouter>
  );
}
