import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { NextRequest } from "next/server"

const auth = vi.hoisted(() => ({
  resetPasswordForEmail: vi.fn(),
  exchangeCodeForSession: vi.fn(),
  getUser: vi.fn(),
  updateUser: vi.fn(),
  signOut: vi.fn(),
  canSignIn: vi.fn(),
  rateLimit: vi.fn(),
  configured: vi.fn(),
}))
vi.mock("@/lib/supabase-server", () => ({
  isSupabaseServerConfigured: auth.configured,
  createSupabaseServerClient: async () => ({ auth }),
}))
vi.mock("@/lib/dashboard-access", () => ({ canSignInToDashboard: auth.canSignIn }))
vi.mock("@/lib/platform-admin-access", async () => {
  const { authRequestOrigin } = await import("@/lib/auth-redirect")
  return {
    isSameOriginMutation: (request: Request) => {
      const origin = request.headers.get("origin")
      return !origin || origin === authRequestOrigin(request.url, request.headers.get("host"))
    },
  }
})
vi.mock("@/lib/rate-limit", () => ({ checkRateLimit: auth.rateLimit }))

import { GET as callback } from "@/app/api/auth/callback/route"
import { POST as forgot } from "@/app/api/auth/password/forgot/route"
import { POST as reset } from "@/app/api/auth/password/reset/route"
import {
  PASSWORD_RECOVERY_COOKIE,
  PASSWORD_RECOVERY_LIFETIME_MS,
  issuePasswordRecoveryToken,
  verifyPasswordRecoveryToken,
} from "@/lib/password-recovery"

const origin = "https://example.test"
const user = { id: "user-one", email: "person@example.com", email_confirmed_at: "2026-01-01" }

const forgotRequest = (body: unknown, headers: Record<string, string> = {}) =>
  new NextRequest(`${origin}/api/auth/password/forgot`, { method: "POST", body: JSON.stringify(body), headers })

async function resetRequest(body: unknown, proofFor: string | null = user.id, issuedAt = Date.now()) {
  const request = new NextRequest(`${origin}/api/auth/password/reset`, { method: "POST", body: JSON.stringify(body) })
  if (proofFor) request.cookies.set(PASSWORD_RECOVERY_COOKIE, (await issuePasswordRecoveryToken(proofFor, issuedAt))!)
  return request
}

beforeEach(() => {
  vi.stubEnv("AUTH_SECRET", "test-only-secret")
  vi.stubEnv("COLORS_DEMO_EXTRA_TESTERS", JSON.stringify({ "tester@example.com": "configured" }))
  auth.configured.mockReturnValue(true)
  auth.rateLimit.mockReturnValue({ ok: true })
  auth.canSignIn.mockResolvedValue(true)
  auth.resetPasswordForEmail.mockResolvedValue({ data: {}, error: null })
  auth.exchangeCodeForSession.mockResolvedValue({ data: { session: {}, user, redirectType: "recovery" }, error: null })
  auth.getUser.mockResolvedValue({ data: { user } })
  auth.updateUser.mockResolvedValue({ data: { user }, error: null })
  auth.signOut.mockResolvedValue({ error: null })
  vi.spyOn(console, "error").mockImplementation(() => {})
})
afterEach(() => vi.unstubAllEnvs())

describe("requesting a password reset", () => {
  it("emails a link that returns through the auth callback to the reset page", async () => {
    const response = await forgot(forgotRequest({ email: " Person@Example.com ", next: "/admin/projects?tab=1" }))
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ ok: true })
    const [email, options] = auth.resetPasswordForEmail.mock.calls[0]
    expect(email).toBe("person@example.com")
    const redirect = new URL(options.redirectTo)
    expect(redirect.origin + redirect.pathname).toBe(`${origin}/api/auth/callback`)
    expect(redirect.searchParams.get("flow")).toBe("recovery")
    expect(redirect.searchParams.get("next")).toBe("/login/reset?next=%2Fadmin%2Fprojects%3Ftab%3D1")
  })

  it("answers identically whether or not the account exists or the email could be sent", async () => {
    const known = await forgot(forgotRequest({ email: user.email }))
    auth.resetPasswordForEmail.mockResolvedValue({ data: null, error: { status: 400, code: "user_not_found" } })
    const unknown = await forgot(forgotRequest({ email: "nobody@example.com" }))
    auth.resetPasswordForEmail.mockRejectedValue(new Error("network"))
    const failed = await forgot(forgotRequest({ email: "third@example.com" }))
    for (const response of [unknown, failed]) {
      expect(response.status).toBe(known.status)
      expect(await response.clone().json()).toEqual({ ok: true })
    }
  })

  it("never sends a reset for a demo tester, whose password is not a Supabase password", async () => {
    const response = await forgot(forgotRequest({ email: "tester@example.com", demo: true }))
    expect(await response.json()).toEqual({ ok: true })
    expect(auth.resetPasswordForEmail).not.toHaveBeenCalled()
  })

  it("keeps the demo sign-in as the place to return to and refuses outside redirects", async () => {
    await forgot(forgotRequest({ email: user.email, next: "/demo/colors", demo: true }))
    await forgot(forgotRequest({ email: user.email, next: "https://evil.example/steal" }))
    const next = (call: number) => new URL(auth.resetPasswordForEmail.mock.calls[call][1].redirectTo).searchParams.get("next")
    expect(next(0)).toBe("/login/reset?next=%2Fdemo%2Fcolors&demo=colors")
    expect(next(1)).toBe("/login/reset")
  })

  it("rejects malformed input, cross-site posts and repeated requests", async () => {
    expect((await forgot(forgotRequest({ email: "not-an-email" }))).status).toBe(400)
    expect((await forgot(forgotRequest({}))).status).toBe(400)
    expect((await forgot(forgotRequest({ email: user.email }, { origin: "https://evil.example" }))).status).toBe(403)
    auth.rateLimit.mockReturnValue({ ok: false, retryAfterMs: 30_000 })
    const limited = await forgot(forgotRequest({ email: user.email }))
    expect(limited.status).toBe(429)
    expect(limited.headers.get("Retry-After")).toBe("30")
    expect(auth.resetPasswordForEmail).not.toHaveBeenCalled()
  })

  it("still answers when Supabase is not configured", async () => {
    auth.configured.mockReturnValue(false)
    expect(await (await forgot(forgotRequest({ email: user.email }))).json()).toEqual({ ok: true })
    expect(auth.resetPasswordForEmail).not.toHaveBeenCalled()
  })
})

describe("opening the emailed reset link", () => {
  const open = (query: string) => callback(new NextRequest(`${origin}/api/auth/callback?${query}`))
  const recoveryQuery = `code=abc&flow=recovery&next=${encodeURIComponent("/login/reset?next=/admin/people")}`

  it("signs the person in and proves the reset to the reset page", async () => {
    const response = await open(recoveryQuery)
    expect(response.headers.get("location")).toBe(`${origin}/login/reset?next=/admin/people`)
    const proof = response.cookies.get(PASSWORD_RECOVERY_COOKIE)
    expect(proof?.httpOnly).toBe(true)
    expect(await verifyPasswordRecoveryToken(proof?.value, user.id)).toBe(true)
    expect(auth.canSignIn).toHaveBeenCalledWith(user, "/admin/people")
  })

  it("sends an expired, reused or wrong-browser link back to the request step", async () => {
    auth.exchangeCodeForSession.mockResolvedValue({ data: { session: null, user: null }, error: { code: "otp_expired" } })
    const expired = await open(recoveryQuery)
    expect(expired.headers.get("location")).toBe(`${origin}/login/forgot?error=expired&next=%2Fadmin%2Fpeople`)
    expect(expired.cookies.get(PASSWORD_RECOVERY_COOKIE)).toBeUndefined()
    const supabaseError = await open("error=access_denied&error_code=otp_expired&flow=recovery&next=%2Flogin%2Freset%3Fdemo%3Dcolors")
    expect(supabaseError.headers.get("location")).toBe(`${origin}/login/forgot?error=expired&demo=colors`)
  })

  it("does not let a Google sign-in or a redirected link reach the reset step", async () => {
    auth.exchangeCodeForSession.mockResolvedValue({ data: { session: {}, user, redirectType: null }, error: null })
    const google = await open(recoveryQuery)
    expect(google.cookies.get(PASSWORD_RECOVERY_COOKIE)).toBeUndefined()
    expect(google.headers.get("location")).toContain("/login/forgot?error=expired")
    expect(auth.signOut).toHaveBeenCalledWith({ scope: "local" })
    auth.exchangeCodeForSession.mockResolvedValue({ data: { session: {}, user, redirectType: "recovery" }, error: null })
    const elsewhere = await open("code=abc&flow=recovery&next=%2Fadmin")
    expect(elsewhere.cookies.get(PASSWORD_RECOVERY_COOKIE)).toBeUndefined()
  })

  it("keeps Groucho invite only and leaves ordinary sign-in unchanged", async () => {
    auth.canSignIn.mockResolvedValue(false)
    const uninvited = await open(recoveryQuery)
    expect(uninvited.headers.get("location")).toBe(`${origin}/login?error=invitation_required`)
    expect(uninvited.cookies.get(PASSWORD_RECOVERY_COOKIE)).toBeUndefined()
    auth.canSignIn.mockResolvedValue(true)
    auth.exchangeCodeForSession.mockResolvedValue({ data: { session: {}, user }, error: null })
    const google = await open("code=abc&next=%2Fadmin%2Fprojects")
    expect(google.headers.get("location")).toBe(`${origin}/admin/projects`)
    expect(google.cookies.get(PASSWORD_RECOVERY_COOKIE)).toBeUndefined()
    expect((await open("next=%2Fadmin")).headers.get("location")).toBe(`${origin}/login?error=google`)
  })
})

describe("setting the new password", () => {
  it("updates the password, ends other sessions and clears the one-time proof", async () => {
    const response = await reset(await resetRequest({ password: "a-brand-new-password" }))
    expect(response.status).toBe(200)
    expect(auth.updateUser).toHaveBeenCalledWith({ password: "a-brand-new-password" })
    expect(auth.signOut).toHaveBeenCalledWith({ scope: "others" })
    expect(response.cookies.get(PASSWORD_RECOVERY_COOKIE)?.value).toBe("")
  })

  it("refuses a signed-in session that did not come from a reset link", async () => {
    for (const request of [
      await resetRequest({ password: "a-brand-new-password" }, null),
      await resetRequest({ password: "a-brand-new-password" }, "someone-else"),
      await resetRequest({ password: "a-brand-new-password" }, user.id, Date.now() - PASSWORD_RECOVERY_LIFETIME_MS - 1000),
    ]) {
      const response = await reset(request)
      expect(response.status).toBe(401)
      expect(await response.json()).toMatchObject({ code: "link_expired" })
    }
    auth.getUser.mockResolvedValue({ data: { user: null } })
    expect((await reset(await resetRequest({ password: "a-brand-new-password" }))).status).toBe(401)
    expect(auth.updateUser).not.toHaveBeenCalled()
  })

  it("rejects a tampered proof and a proof signed with another secret", async () => {
    const token = (await issuePasswordRecoveryToken(user.id))!
    expect(await verifyPasswordRecoveryToken(`${token}x`, user.id)).toBe(false)
    vi.stubEnv("AUTH_SECRET", "a-different-secret")
    expect(await verifyPasswordRecoveryToken(token, user.id)).toBe(false)
    vi.stubEnv("AUTH_SECRET", "")
    expect(await issuePasswordRecoveryToken(user.id)).toBeNull()
  })

  it("explains passwords that are too short, too long, weak or unchanged", async () => {
    expect((await reset(await resetRequest({ password: "short" }))).status).toBe(422)
    expect((await reset(await resetRequest({ password: "x".repeat(73) }))).status).toBe(422)
    expect((await reset(await resetRequest({}))).status).toBe(422)
    expect(auth.updateUser).not.toHaveBeenCalled()
    auth.updateUser.mockResolvedValue({ data: { user: null }, error: { status: 422, code: "weak_password" } })
    expect(await (await reset(await resetRequest({ password: "password123" }))).json()).toMatchObject({ code: "weak_password" })
    auth.updateUser.mockResolvedValue({ data: { user: null }, error: { status: 422, code: "same_password" } })
    const same = await reset(await resetRequest({ password: "password123" }))
    expect(await same.json()).toMatchObject({ code: "same_password" })
    expect(same.cookies.get(PASSWORD_RECOVERY_COOKIE)).toBeUndefined()
  })

  it("treats a lapsed session as an expired link and reports other failures", async () => {
    auth.updateUser.mockResolvedValue({ data: { user: null }, error: { status: 403, code: "session_not_found" } })
    expect((await reset(await resetRequest({ password: "a-brand-new-password" }))).status).toBe(401)
    auth.updateUser.mockResolvedValue({ data: { user: null }, error: { status: 500, code: "unexpected_failure" } })
    expect((await reset(await resetRequest({ password: "a-brand-new-password" }))).status).toBe(502)
    expect(auth.signOut).not.toHaveBeenCalled()
  })
})
