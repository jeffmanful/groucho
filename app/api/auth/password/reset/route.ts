import { NextRequest, NextResponse } from "next/server"
import { DEMO_AUTH_COOKIE } from "@/lib/colors-demo-token"
import {
  PASSWORD_MAX_LENGTH,
  PASSWORD_MIN_LENGTH,
  PASSWORD_RECOVERY_COOKIE,
  verifyPasswordRecoveryToken,
} from "@/lib/password-recovery"
import { isSameOriginMutation } from "@/lib/platform-admin-access"
import { checkRateLimit } from "@/lib/rate-limit"
import {
  createSupabaseServerClient,
  isSupabaseServerConfigured,
} from "@/lib/supabase-server"

const expired = () => {
  const response = NextResponse.json(
    { error: "This reset link has expired. Request a new one.", code: "link_expired" },
    { status: 401 },
  )
  response.cookies.delete(PASSWORD_RECOVERY_COOKIE)
  return response
}

/** Sets a new password for the person who just opened an emailed reset link. */
export async function POST(request: NextRequest) {
  if (!isSameOriginMutation(request)) {
    return NextResponse.json({ error: "Invalid request origin." }, { status: 403 })
  }
  const body = await request.json().catch(() => null)
  const password = body?.password
  if (typeof password !== "string" || password.length < PASSWORD_MIN_LENGTH) {
    return NextResponse.json(
      { error: `Use at least ${PASSWORD_MIN_LENGTH} characters.`, code: "weak_password" },
      { status: 422 },
    )
  }
  if (new TextEncoder().encode(password).length > PASSWORD_MAX_LENGTH) {
    return NextResponse.json(
      { error: `Use no more than ${PASSWORD_MAX_LENGTH} characters.`, code: "weak_password" },
      { status: 422 },
    )
  }
  if (!isSupabaseServerConfigured()) {
    return NextResponse.json({ error: "Password reset is unavailable." }, { status: 503 })
  }

  const client = await createSupabaseServerClient()
  const { data: { user } } = await client.auth.getUser()
  if (!user || !await verifyPasswordRecoveryToken(request.cookies.get(PASSWORD_RECOVERY_COOKIE)?.value, user.id)) {
    return expired()
  }
  if (!checkRateLimit({ namespace: "password-reset", key: user.id, limit: 10, windowMs: 10 * 60_000 }).ok) {
    return NextResponse.json({ error: "Too many attempts. Please try again shortly." }, { status: 429 })
  }

  const { error } = await client.auth.updateUser({ password })
  if (error) {
    if (error.code === "weak_password") {
      return NextResponse.json(
        { error: "That password is too easy to guess. Choose a stronger one.", code: "weak_password" },
        { status: 422 },
      )
    }
    if (error.code === "same_password") {
      return NextResponse.json(
        { error: "That is already your password. Choose a different one.", code: "same_password" },
        { status: 422 },
      )
    }
    if (error.status === 401 || error.status === 403 || error.code === "session_not_found") return expired()
    console.error("Password could not be updated", error.status, error.code)
    return NextResponse.json({ error: "Your password could not be updated. Please try again." }, { status: 502 })
  }

  // A reset usually follows a lost or exposed password, so end every other session.
  await client.auth.signOut({ scope: "others" }).catch(() => null)

  const response = NextResponse.json({ ok: true })
  response.cookies.delete(PASSWORD_RECOVERY_COOKIE)
  response.cookies.delete("pe_auth")
  response.cookies.delete(DEMO_AUTH_COOKIE)
  return response
}
