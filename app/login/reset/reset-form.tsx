"use client"

import { PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH, passwordFlowPath } from "@/lib/password-recovery"
import Link from "next/link"
import { useState } from "react"
import styles from "../login.module.css"

export default function ResetForm({
  email,
  nextPath,
  demoLogin,
}: {
  /** Empty when the reset link is missing, expired or already used. */
  email: string
  nextPath: string
  demoLogin: boolean
}) {
  const [password, setPassword] = useState("")
  const [showPassword, setShowPassword] = useState(false)
  const [error, setError] = useState("")
  const [loading, setLoading] = useState(false)
  const [expired, setExpired] = useState(!email)
  const forgotPath = passwordFlowPath("/login/forgot", nextPath, demoLogin)

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    setError("")
    if (password.length < PASSWORD_MIN_LENGTH) {
      setError(`Use at least ${PASSWORD_MIN_LENGTH} characters.`)
      return
    }
    setLoading(true)
    try {
      const res = await fetch("/api/auth/password/reset", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password }),
      })
      if (res.ok) {
        // The demo needs its own sign-in, so return there with the new password ready to use.
        window.location.assign(
          demoLogin ? passwordFlowPath("/login", nextPath, true, { reset: "done" }) : nextPath,
        )
        return
      }
      const data = await res.json().catch(() => ({}))
      if (res.status === 401) {
        setExpired(true)
      } else if (res.status === 422 && typeof data.error === "string") {
        setError(data.error)
      } else if (res.status === 429) {
        setError("Too many attempts. Wait a few minutes, then try again.")
      } else {
        setError("Your password could not be updated. Please try again.")
      }
    } catch {
      setError("Groucho couldn't be reached. Check your connection and try again.")
    }
    setLoading(false)
  }

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <Link href="/login" className={styles.brand} aria-label="Groucho sign in">
          groucho<span>.</span>
        </Link>
        <Link href={passwordFlowPath("/login", nextPath, demoLogin)} className={styles.headerLink}>Back to sign in</Link>
      </header>

      <main className={styles.main}>
        <div className={styles.panel}>
          {expired ? (
            <>
              <div className={styles.intro}>
                <h1 className={styles.title}>This reset link has expired</h1>
                <p className={styles.lede}>
                  Reset links work once, for a limited time, in the browser that requested them.
                  Request a new one to continue.
                </p>
              </div>
              <Link href={forgotPath} className={styles.submit}>Request a new link</Link>
            </>
          ) : (
            <>
              <div className={styles.intro}>
                <h1 className={styles.title}>Set a new password</h1>
                <p className={styles.lede}>For {email}. You will be signed out on your other devices.</p>
              </div>

              <form onSubmit={handleSubmit} className={styles.form}>
                {error ? (
                  <div role="alert" className={styles.alert}>
                    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
                      <circle cx="8" cy="8" r="6" />
                      <path d="M8 5v3.5M8 10.8v.01" />
                    </svg>
                    <span>{error}</span>
                  </div>
                ) : null}
                {/* Lets password managers save the new password against the right account. */}
                <input type="email" value={email} autoComplete="username" readOnly hidden />
                <div className={styles.field}>
                  <label htmlFor="new-password">New password</label>
                  <span className={error ? styles.passwordInvalid : styles.password}>
                    <input
                      id="new-password"
                      type={showPassword ? "text" : "password"}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      autoComplete="new-password"
                      minLength={PASSWORD_MIN_LENGTH}
                      maxLength={PASSWORD_MAX_LENGTH}
                      required
                      autoFocus
                      disabled={loading}
                      aria-invalid={Boolean(error) || undefined}
                      aria-describedby="new-password-hint"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((value) => !value)}
                      aria-label={showPassword ? "Hide password" : "Show password"}
                      aria-pressed={showPassword}
                    >
                      {showPassword ? "Hide" : "Show"}
                    </button>
                  </span>
                  <span id="new-password-hint" className={styles.hint}>At least {PASSWORD_MIN_LENGTH} characters.</span>
                </div>
                <button type="submit" disabled={loading} className={styles.submit} aria-busy={loading || undefined}>
                  {loading ? "Saving…" : demoLogin ? "Save password" : "Save password and sign in"}
                </button>
              </form>
            </>
          )}
        </div>
      </main>
    </div>
  )
}
