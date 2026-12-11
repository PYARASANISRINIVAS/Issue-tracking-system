import { useState } from "react";
import { changePassword, getUser } from "./api";
import Icon from "./Icons";
import "./Profile.css";

/* Each rule for a new password, checked as the user types. */
const RULES = [
  { label: "At least 8 characters", ok: (p) => p.length >= 8 },
  { label: "A letter and a number", ok: (p) => /[A-Za-z]/.test(p) && /\d/.test(p) },
  { label: "No space at the start or end", ok: (p) => p.length > 0 && p.trim() === p },
];

function PasswordInput({ id, label, value, onChange, autoComplete }) {
  const [shown, setShown] = useState(false);
  return (
    <label className="pw-field" htmlFor={id}>
      <span>{label}</span>
      <div className="pw-input">
        <input id={id} type={shown ? "text" : "password"} value={value} autoComplete={autoComplete}
          maxLength={128} onChange={(e) => onChange(e.target.value)} />
        <button type="button" onClick={() => setShown((s) => !s)}
          aria-label={shown ? `Hide ${label.toLowerCase()}` : `Show ${label.toLowerCase()}`}>
          <Icon name={shown ? "eyeOff" : "eye"} size={16} />
        </button>
      </div>
    </label>
  );
}

function ChangePassword() {
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState(false);

  const rulesOk = RULES.every((r) => r.ok(next));
  const matches = next.length > 0 && next === confirm;
  const ready = current && rulesOk && matches && !busy;

  async function submit(e) {
    e.preventDefault();
    if (!ready) return;
    setBusy(true);
    setError("");
    setDone(false);
    try {
      await changePassword(current, next);
      setDone(true);
      setCurrent(""); setNext(""); setConfirm("");
    } catch (err) {
      setError(err.message || "Could not change the password. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="profile-section pw-section">
      <div className="profile-section-heading">
        <h2>Change password</h2>
        <p>Enter your current password, then choose a new one.</p>
      </div>

      <form className="pw-form" onSubmit={submit}>
        {error && <p className="pw-msg pw-err" role="alert"><Icon name="alert" size={15} /> {error}</p>}
        {done && <p className="pw-msg pw-ok" role="status"><Icon name="checkCircle" size={15} /> Password changed. Use the new one next time you sign in.</p>}

        <PasswordInput id="pw-current" label="Current password" value={current}
          onChange={(v) => { setCurrent(v); setError(""); setDone(false); }} autoComplete="current-password" />
        <div className="pw-row">
          <PasswordInput id="pw-new" label="New password" value={next}
            onChange={(v) => { setNext(v); setError(""); setDone(false); }} autoComplete="new-password" />
          <PasswordInput id="pw-confirm" label="Confirm new password" value={confirm}
            onChange={(v) => { setConfirm(v); setError(""); setDone(false); }} autoComplete="new-password" />
        </div>

        <ul className="pw-rules">
          {RULES.map((r) => (
            <li key={r.label} className={r.ok(next) ? "ok" : ""}>
              <Icon name={r.ok(next) ? "check" : "x"} size={12} strokeWidth={2.6} /> {r.label}
            </li>
          ))}
          <li className={matches ? "ok" : ""}>
            <Icon name={matches ? "check" : "x"} size={12} strokeWidth={2.6} /> Both new passwords match
          </li>
        </ul>

        <div className="pw-actions">
          <button type="submit" className="pw-submit" disabled={!ready}>
            <Icon name="key" size={15} /> {busy ? "Saving…" : "Change password"}
          </button>
        </div>
      </form>
    </section>
  );
}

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

      <ChangePassword />

    </div>
  );
}
