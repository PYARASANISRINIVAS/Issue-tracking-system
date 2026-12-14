
import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { login, requestAccess } from "./api";
import BrandLogo from "./BrandLogo";
import "./Login.css";

export default function Login() {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  const [view, setView] = useState("signin");   // signin | request

  const navigate = useNavigate();

  async function handleSubmit(e) {
    e.preventDefault();

    setError("");
    setLoading(true);

    try {
      await login(username, password);
      // Employees: the assistant opens by itself shortly after signing in.
      sessionStorage.removeItem("assistant.autoOpened");
      navigate("/");
    } catch (err) {
      setError(err.message === "Login failed" ? "Invalid username or password. Please try again." : err.message);
    } finally {
      setLoading(false);
    }
  }

  if (view === "request") {
    return (
      <div className="login-page">
        <div className="login-card wide">
          <div className="login-heading">
            <BrandLogo size="normal" />
          </div>
          <RequestAccess onBack={() => setView("signin")} />
        </div>
      </div>
    );
  }

  return (
    <div className="login-page">

          <div className="login-card">

            <div className="login-heading">
              <BrandLogo size="normal" />
            </div>

            <form onSubmit={handleSubmit}>

              {/* Username */}
              <div className="input-group">

                <label htmlFor="username">
                  Username
                </label>

                <input
                  id="username"
                  type="text"
                  placeholder="Enter your username"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  autoComplete="username"
                  required
                />

              </div>

              {/* Password */}
              <div className="input-group">

                <div className="label-row">
                  <label htmlFor="password">
                    Password
                  </label>
                  {/* Not active yet: shown so people know it's coming */}
                  <a href="#" className="login-link disabled" aria-disabled="true" tabIndex={-1}
                    title="Coming soon. For now, ask your manager to reset your password."
                    onClick={(e) => e.preventDefault()}>
                    Forgot password?
                  </a>
                </div>

                <input
                  id="password"
                  type="password"
                  placeholder="Enter your password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  autoComplete="current-password"
                  required
                />

              </div>

              {/* Error Message */}
              {error && (
                <div className="login-error" role="alert">
                  {error}
                </div>
              )}

              {/* Login Button */}
              <button
                type="submit"
                className="login-button"
                disabled={loading}
              >
                {loading ? "Signing in…" : "Sign in"}
              </button>

            </form>

            <p className="login-foot">
              Need access for your company?{" "}
              <button type="button" className="login-link" onClick={() => setView("request")}>Request access</button>
            </p>

          </div>

    </div>
  );
}

const EMPTY = { full_name: "", company: "", email: "", phone: "", job_title: "", need: "" };

/* A company's manager asks for sign-in details. The request is only logged for the owner. */
function RequestAccess({ onBack }) {
  const [f, setF] = useState(EMPTY);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState("");
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });

  async function submit(e) {
    e.preventDefault();
    setError("");
    setBusy(true);
    try {
      const body = Object.fromEntries(Object.entries(f).map(([k, v]) => [k, v.trim() || null]));
      const res = await requestAccess(body);
      setDone(res.message);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  if (done) {
    return (
      <div className="request-done" role="status">
        <h2>Request received</h2>
        <p>{done}</p>
        <button type="button" className="login-button" onClick={onBack}>Back to sign in</button>
      </div>
    );
  }

  return (
    <form onSubmit={submit}>
      <h2 className="request-title">Request access</h2>
      <p className="request-sub">For managers: tell us about your company and what you need. We'll send your sign-in details by email.</p>
      <div className="input-row">
        <div className="input-group">
          <label htmlFor="ra-name">Your name</label>
          <input id="ra-name" value={f.full_name} onChange={set("full_name")} required minLength={2} maxLength={100} autoComplete="name" />
        </div>
        <div className="input-group">
          <label htmlFor="ra-company">Company</label>
          <input id="ra-company" value={f.company} onChange={set("company")} required minLength={2} maxLength={120} autoComplete="organization" />
        </div>
      </div>
      <div className="input-row">
        <div className="input-group">
          <label htmlFor="ra-email">Work email</label>
          <input id="ra-email" type="email" value={f.email} onChange={set("email")} required maxLength={254} autoComplete="email" />
        </div>
        <div className="input-group">
          <label htmlFor="ra-phone">Phone <span className="opt">(optional)</span></label>
          <input id="ra-phone" type="tel" value={f.phone} onChange={set("phone")} maxLength={24} autoComplete="tel" />
        </div>
      </div>
      <div className="input-group">
        <label htmlFor="ra-title">Job title <span className="opt">(optional)</span></label>
        <input id="ra-title" value={f.job_title} onChange={set("job_title")} maxLength={100} autoComplete="organization-title" />
      </div>
      <div className="input-group">
        <label htmlFor="ra-need">What do you need?</label>
        <textarea id="ra-need" value={f.need} onChange={set("need")} required minLength={10} maxLength={1500} rows={4}
          placeholder="e.g. We're a 200-person company and want our IT and HR teams to track issues here." />
      </div>
      {error && <div className="login-error" role="alert">{error}</div>}
      <button type="submit" className="login-button" disabled={busy}>{busy ? "Sending…" : "Send request"}</button>
      <p className="login-foot">
        <button type="button" className="login-link" onClick={onBack}>← Back to sign in</button>
      </p>
    </form>
  );
}
