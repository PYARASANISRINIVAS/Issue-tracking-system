
import { useEffect, useState } from "react";
import { NavLink, Outlet, useNavigate, Navigate } from "react-router-dom";
import { getUser, logout, refreshMe } from "./api";
import BrandLogo from "./BrandLogo";
import Icon from "./Icons";
import NotificationBell from "./NotificationBell";
import AssistantWidget from "./AssistantWidget";
import "./Layout.css";

export default function Layout() {
  const navigate = useNavigate();
  const user = getUser();
  const [, setServerRole] = useState(null);

  // The role inside the token can be out of date if a manager changed it.
  // Ask the server once per visit; a 401 here logs the user out.
  useEffect(() => {
    refreshMe().then((me) => setServerRole(me.role)).catch(() => {});
  }, []);

  if (!user) {
    return <Navigate to="/login" replace />;
  }

  const role = (user.role || "").toLowerCase();

  const menuItems = [
    { label: "Overview", path: "/", icon: "home", roles: ["agent", "manager"], end: true },
    {
      label: role === "agent" && user.department ? `${user.department} Issues` : "All Issues",
      path: "/issues", icon: "list", roles: ["agent", "manager"],
    },
    { label: "Report an Issue", path: "/report", icon: "plus", roles: ["employee"] },
    { label: "My Reports", path: "/my", icon: "clipboard", roles: ["employee"] },
    { label: "Analytics", path: "/analytics", icon: "chart", roles: ["agent", "manager"] },
    { label: "Alerts", path: "/alerts", icon: "alert", roles: ["employee", "agent", "manager"] },
    { label: "Admin", path: "/admin", icon: "users", roles: ["manager"], section: "Manage" },
  ];

  const visibleMenuItems = menuItems.filter((item) =>
    item.roles.includes(role)
  );
  // Group labels only help when there is more than one group (managers).
  const grouped = visibleMenuItems.some((item) => item.section);

  // The sidebar card shows the department, not the person.
  const deptMissing = role === "agent" && !user.department;
  const deptLabel =
    role === "agent" ? (user.department ? `${user.department} department` : "No department")
      : role === "manager" ? "All departments"
        : "Employee";

  const handleLogout = () => {
    logout();
    navigate("/login", { replace: true });
  };

  return (
    <div className="layout">
      <aside className="sidebar">
        <div className="sidebar-brand">
          <BrandLogo size="small" />
        </div>

        {/* The card is the link to My Profile (no separate menu item). */}
        <NavLink
          to="/profile"
          className={({ isActive }) => `user-info ${isActive ? "active" : ""}`}
          title="My profile"
        >
          <div className="user-avatar"><Icon name="building" size={16} /></div>

          <div className="user-details">
            <span className="user-name">{user.username}</span>
            <strong className={deptMissing ? "user-dept-missing" : ""}>{deptLabel}</strong>
          </div>
          <span className="user-go" aria-hidden="true">›</span>
        </NavLink>

        <nav className="nav">
          {grouped && <span className="nav-heading">Workspace</span>}

          {visibleMenuItems.map((item, i) => (
            <div key={item.path} className="nav-group">
              {grouped && item.section && item.section !== visibleMenuItems[i - 1]?.section && (
                <span className="nav-heading nav-heading-gap">{item.section}</span>
              )}
              <NavLink
                to={item.path}
                end={item.end}
                className={({ isActive }) => `nav-link ${isActive ? "active" : ""}`}
              >
                <Icon name={item.icon} size={16} className="nav-icon" />
                <span>{item.label}</span>
              </NavLink>
            </div>
          ))}
        </nav>

        <div className="sidebar-bottom">
          <button type="button" className="logout-button" onClick={handleLogout}>
            <Icon name="logout" size={16} />
            <span>Log out</span>
          </button>        </div>
      </aside>

      <main className="main">
        <header className="topbar">
          <NotificationBell />
        </header>
        {/* Keyed by role so pages re-check access if the role changes. */}
        <Outlet key={`${role}:${user.department || ""}`} />
      </main>

      {/* Employees raise issues with the assistant, from any page. */}
      {role === "employee" && <AssistantWidget key={user.username} />}
    </div>
  );
}
