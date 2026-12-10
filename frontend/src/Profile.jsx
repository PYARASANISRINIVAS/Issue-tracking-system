
import { getUser } from "./api";
import "./Profile.css";

export default function Profile() {
  const user = getUser();

  const username = user?.username || "User";
  const role = user?.role || "employee";

  const roleLabels = {
    employee: "Employee",
    agent: "Department Agent",
    manager: "Manager",
  };

  const initials = username
    .split(/[\s._-]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase())
    .slice(0, 2)
    .join("");

  return (
    <div className="profile-page">

      {/* Header */}
      <div className="profile-header">
        <div>
          <span className="profile-eyebrow">ACCOUNT SETTINGS</span>
          <h1>My Profile</h1>
          <p>Manage and view your account information.</p>
        </div>
      </div>

      {/* Profile Overview */}
      <section className="profile-overview">
        <div className="profile-avatar">
          {initials}
        </div>

        <div className="profile-overview-info">
          <h2>{username}</h2>
          <p>{roleLabels[role] || role}</p>

          <div className="profile-account-status">
            <span className="profile-status-dot"></span>
            Active Account
          </div>
        </div>

        <div className="profile-verified">
          <span>✓</span>
          Authorized User
        </div>
      </section>

      {/* Account Information */}
      <section className="profile-section">
        <div className="profile-section-heading">
          <h2>Account Information</h2>
          <p>Your registered account details.</p>
        </div>

        <div className="profile-info-grid">

          <div className="profile-info-card">
            <div className="profile-info-icon">♙</div>
            <div>
              <span>Username</span>
              <h3>{username}</h3>
            </div>
          </div>

          <div className="profile-info-card">
            <div className="profile-info-icon">♧</div>
            <div>
              <span>Account Role</span>
              <h3>{roleLabels[role] || role}</h3>
            </div>
          </div>

          <div className="profile-info-card">
            <div className="profile-info-icon">✓</div>
            <div>
              <span>Account Status</span>
              <h3 className="profile-active-text">Active</h3>
            </div>
          </div>

          <div className="profile-info-card">
            <div className="profile-info-icon">⌂</div>
            <div>
              <span>Organization</span>
              <h3>Acxelin Agentix</h3>
            </div>
          </div>

        </div>
      </section>

    </div>
  );
}
