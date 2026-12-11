
import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { login } from "./api";
import BrandLogo from "./BrandLogo";
import "./Login.css";

export default function Login() {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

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
    } catch {
      setError("Invalid username or password. Please try again.");
    } finally {
      setLoading(false);
    }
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

                <label htmlFor="password">
                  Password
                </label>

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

          </div>

    </div>
  );
}
