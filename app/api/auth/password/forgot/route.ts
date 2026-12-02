import { NextRequest, NextResponse } from "next/server"
import { authRequestOrigin, safeAuthPath } from "@/lib/auth-redirect"
import { isDemoTesterEmail } from "@/lib/colors-demo-token"
import { passwordFlowPath } from "@/lib/password-recovery"
import { isSameOriginMutation } from "@/lib/platform-admin-access"
import { checkRateLimit } from "@/lib/rate-limit"
import {
  createSupabaseServerClient,
  isSupabaseServerConfigured,
} from "@/lib/supabase-server"

function tooManyAttempts(retryAfterMs: number) {
  return NextResponse.json(
    { error: "Too many attempts. Please try again shortly." },
    { status: 429, headers: { "Retry-After": String(Math.ceil(retryAfterMs / 1000)) } },
  )
}

/**
 * Starts a password reset. The reply is the same whether or not the email
 * belongs to an account, so it cannot be used to discover who has one.
 */
export async function POST(request: NextRequest) {
  if (!isSameOriginMutation(request)) {
    return NextResponse.json({ error: "Invalid request origin." }, { status: 403 })
  }
  const body = await request.json().catch(() => null)
  const email = typeof body?.email === "string" ? body.email.trim().toLowerCase() : ""
  if (!email || email.length > 320 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return NextResponse.json({ error: "Enter a valid email address." }, { status: 400 })
  }

  // Limits apply to every address alike, so they reveal nothing about accounts.
  const perEmail = checkRateLimit({ namespace: "password-forgot", key: email, limit: 3, windowMs: 10 * 60_000 })
  if (!perEmail.ok) return tooManyAttempts(perEmail.retryAfterMs)
  const address = (request.headers.get("x-vercel-forwarded-for") ?? request.headers.get("x-forwarded-for") ?? "")
    .split(",")[0].trim()
  if (address) {
    const perAddress = checkRateLimit({ namespace: "password-forgot-ip", key: address, limit: 10, windowMs: 10 * 60_000 })
    if (!perAddress.ok) return tooManyAttempts(perAddress.retryAfterMs)
  }

  // Demo tester passwords are set in configuration, not in Supabase, so there is nothing to reset.
  if (isSupabaseServerConfigured() && !isDemoTesterEmail(email)) {
    const nextPath = safeAuthPath(typeof body?.next === "string" ? body.next : null)
    const callback = new URL("/api/auth/callback", authRequestOrigin(request.url, request.headers.get("host")))
    callback.searchParams.set("flow", "recovery")
    callback.searchParams.set("next", passwordFlowPath("/login/reset", nextPath, body?.demo === true))
    try {
      const client = await createSupabaseServerClient()
      const { error } = await client.auth.resetPasswordForEmail(email, { redirectTo: callback.toString() })
      if (error) console.error("Password reset email could not be requested", error.status, error.code)
    } catch (error) {
      console.error("Password reset email could not be requested", error instanceof Error ? error.name : "unknown")
    }
  }

  return NextResponse.json({ ok: true })
}
