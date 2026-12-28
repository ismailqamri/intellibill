"use client";

import { FormEvent, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Check, Circle } from "lucide-react";
import IntelliBillLogo from "@/components/IntelliBillLogo";
import styles from "./signup.module.css";

const API_URL =
  process.env.NEXT_PUBLIC_API_URL || "http://localhost:5001/api";

const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const passwordRequirements = [
  { label: "At least 8 characters", passes: (value: string) => Array.from(value).length >= 8 },
  { label: "An uppercase letter (A–Z)", passes: (value: string) => /[A-Z]/.test(value) },
  { label: "A lowercase letter (a–z)", passes: (value: string) => /[a-z]/.test(value) },
  { label: "A number (0–9)", passes: (value: string) => /[0-9]/.test(value) },
  { label: "A special character (such as @, #, $, or !)", passes: (value: string) => /[\p{P}\p{S}]/u.test(value) },
];

export default function SignUpPage() {
  const router = useRouter();

  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [passwordCheckRequested, setPasswordCheckRequested] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const passwordInput = useRef<HTMLInputElement>(null);
  const confirmationInput = useRef<HTMLInputElement>(null);

  const checklist = passwordRequirements.map(({ label, passes }) => ({
    label,
    satisfied: passes(password),
  }));
  const passwordMeetsRequirements = checklist.every(({ satisfied }) => satisfied);
  const showPasswordError = passwordCheckRequested && !passwordMeetsRequirements;
  const passwordsDoNotMatch = confirmPassword !== "" && password !== confirmPassword;

  const handleSignUp = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();

    setError("");
    setSuccess("");

    const trimmedName = name.trim();
    const trimmedEmail = email.trim().toLowerCase();

    if (!trimmedName || !trimmedEmail || !password || !confirmPassword) {
      setError("Please complete all required fields.");
      return;
    }

    if (!emailPattern.test(trimmedEmail)) {
      setError("Please enter a valid email address.");
      return;
    }

    if (!passwordMeetsRequirements) {
      setPasswordCheckRequested(true);
      passwordInput.current?.focus();
      return;
    }

    if (passwordsDoNotMatch) {
      confirmationInput.current?.focus();
      return;
    }

    try {
      setLoading(true);

      const response = await fetch(`${API_URL}/auth/register`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          name: trimmedName,
          email: trimmedEmail,
          password,
        }),
      });

      const data = await response.json();

      if (!response.ok || !data.success) {
        throw new Error(data.message || "Could not create your account.");
      }

      setSuccess("Account created successfully. Redirecting to sign in...");

      window.setTimeout(() => {
        router.replace("/login");
      }, 1200);
    } catch (signUpError) {
      setError(
        signUpError instanceof Error
          ? signUpError.message
          : "Something went wrong. Please try again."
      );
    } finally {
      setLoading(false);
    }
  };

  return (
    <main className="login-page">
      <div className="login-container">
        <div className="login-brand">
          <div className="brand-logo">
            <IntelliBillLogo size={42} />
          </div>
          <h1>IntelliBill</h1>
          <p>AI-Powered GST Billing System</p>
        </div>

        <div className="login-card">
          <div className="login-heading">
            <h2>Create account</h2>
            <p>Set up access to your workspace</p>
          </div>

          <form onSubmit={handleSignUp} className="login-form">
            <div className="form-group">
              <label htmlFor="name">Full Name</label>
              <input
                id="name"
                type="text"
                placeholder="Your name"
                value={name}
                onChange={(event) => setName(event.target.value)}
                autoComplete="name"
                required
              />
            </div>

            <div className="form-group">
              <label htmlFor="email">Email address</label>
              <input
                id="email"
                type="email"
                placeholder="you@example.com"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                autoComplete="email"
                required
              />
            </div>

            <div className="form-group">
              <label htmlFor="password">Password</label>
              <div className="password-wrapper">
                <input
                  ref={passwordInput}
                  id="password"
                  type={showPassword ? "text" : "password"}
                  placeholder="Create a password"
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  autoComplete="new-password"
                  aria-describedby={showPasswordError ? "password-requirements password-error" : "password-requirements"}
                  aria-invalid={showPasswordError || undefined}
                  required
                />
                <button
                  type="button"
                  className="password-toggle"
                  aria-controls="password"
                  aria-label={showPassword ? "Hide password" : "Show password"}
                  onClick={() => setShowPassword((previous) => !previous)}
                >
                  {showPassword ? "Hide" : "Show"}
                </button>
              </div>
              <ul id="password-requirements" className={styles.checklist} aria-label="Password requirements">
                {checklist.map(({ label, satisfied }) => (
                  <li key={label} data-satisfied={satisfied}>
                    {satisfied ? <Check size={14} aria-hidden="true" /> : <Circle size={14} aria-hidden="true" />}
                    <span>
                      <span className="sr-only">{satisfied ? "Met: " : "Not met: "}</span>
                      {label}
                    </span>
                  </li>
                ))}
              </ul>
              {showPasswordError && (
                <p id="password-error" className={styles.fieldError} role="alert">
                  Your password must meet all five requirements.
                </p>
              )}
            </div>

            <div className="form-group">
              <label htmlFor="confirm-password">Confirm Password</label>
              <div>
                <div className="password-wrapper">
                  <input
                    ref={confirmationInput}
                    id="confirm-password"
                    type={showConfirmPassword ? "text" : "password"}
                    placeholder="Confirm your password"
                    value={confirmPassword}
                    onChange={(event) => setConfirmPassword(event.target.value)}
                    autoComplete="new-password"
                    aria-describedby="confirm-password-error"
                    aria-invalid={passwordsDoNotMatch || undefined}
                    required
                  />
                  <button
                    type="button"
                    className="password-toggle"
                    aria-controls="confirm-password"
                    aria-label={showConfirmPassword ? "Hide confirmation password" : "Show confirmation password"}
                    onClick={() => setShowConfirmPassword((previous) => !previous)}
                  >
                    {showConfirmPassword ? "Hide" : "Show"}
                  </button>
                </div>
                <p id="confirm-password-error" className={`${styles.fieldError} ${styles.confirmationError}`} role="status">
                  {passwordsDoNotMatch ? "Passwords do not match." : ""}
                </p>
              </div>
            </div>

            {error && (
              <div className="login-error" role="alert">
                {error}
              </div>
            )}

            {success && (
              <div className="login-success" role="status">
                {success}
              </div>
            )}

            <button type="submit" className="login-button" disabled={loading}>
              {loading ? "Creating account..." : "Create Account"}
            </button>
          </form>

          <p className="auth-switch">
            Already have an account? <Link href="/login">Sign In</Link>
          </p>
        </div>

        <p className="login-footer">Secure billing and inventory management</p>
      </div>
    </main>
  );
}
