"use client"

import { passwordFlowPath } from "@/lib/password-recovery"
import Link from "next/link"
import { useState } from "react"
import styles from "../login.module.css"

export default function ForgotForm({
  initialError,
  nextPath,
  demoLogin,
}: {
  initialError: string
  nextPath: string
  demoLogin: boolean
}) {
  const [email, setEmail] = useState("")
  const [error, setError] = useState(initialError)
  const [loading, setLoading] = useState(false)
  const [sentTo, setSentTo] = useState("")
  const signInPath = passwordFlowPath("/login", nextPath, demoLogin)

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    setError("")
    setLoading(true)
    try {
      const res = await fetch("/api/auth/password/forgot", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, next: nextPath, demo: demoLogin }),
      })
      if (res.ok) {
        setSentTo(email.trim())
      } else if (res.status === 429) {
        setError("Too many attempts. Wait a few minutes, then try again.")
      } else if (res.status === 400) {
        setError("Enter a valid email address.")
      } else {
        setError("Password reset is temporarily unavailable. Please try again shortly.")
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
        <Link href={signInPath} className={styles.headerLink}>Back to sign in</Link>
      </header>

      <main className={styles.main}>
        <div className={styles.panel}>
          {sentTo ? (
            <>
              <div className={styles.intro}>
                <h1 className={styles.title}>Check your email</h1>
                <p className={styles.lede} role="status">
                  If an account exists for {sentTo}, a link to set a new password is on its way.
                  It expires in one hour and must be opened in this browser.
                </p>
              </div>
              <div className={styles.footer}>
                <span>
                  Nothing after a few minutes? Check your spam folder, or{" "}
                  <Link href={passwordFlowPath("/login/forgot", nextPath, demoLogin)} onClick={() => setSentTo("")}>
                    try another email
                  </Link>.
                </span>
                <span><Link href={signInPath}>Back to sign in</Link></span>
              </div>
            </>
          ) : (
            <>
              <div className={styles.intro}>
                <h1 className={styles.title}>Reset your password</h1>
                <p className={styles.lede}>
                  Enter your account email and we will send a link to set a new password.
                  This also works if you have only ever signed in with Google.
                </p>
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
                <label className={styles.field}>
                  Email
                  <input
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="you@company.com"
                    autoComplete="username"
                    required
                    autoFocus
                    disabled={loading}
                    className={styles.input}
                  />
                </label>
                <button type="submit" disabled={loading} className={styles.submit} aria-busy={loading || undefined}>
                  {loading ? "Sending…" : "Send reset link"}
                </button>
              </form>

              {demoLogin ? (
                <div className={styles.footer}>
                  <span>
                    This resets platform administrator accounts. Demo account passwords are issued by the
                    Groucho team and cannot be reset here.
                  </span>
                </div>
              ) : null}
            </>
          )}
        </div>
      </main>
    </div>
  )
}
