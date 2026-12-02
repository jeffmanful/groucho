import { NextRequest, NextResponse } from "next/server"
import { createSupabaseServerClient, isSupabaseServerConfigured } from "@/lib/supabase-server"
import { safeAuthPath, authRequestOrigin } from "@/lib/auth-redirect"
import { DEMO_AUTH_COOKIE } from "@/lib/colors-demo-token"
import { canSignInToDashboard } from "@/lib/dashboard-access"
import {
  PASSWORD_RECOVERY_COOKIE,
  PASSWORD_RECOVERY_LIFETIME_MS,
  issuePasswordRecoveryToken,
  passwordFlowPath,
} from "@/lib/password-recovery"

/** Where the person meant to go once a reset finishes, read from the reset page's own query. */
function recoveryDestination(next: string) {
  const target = new URL(next, "https://groucho.invalid")
  return {
    isResetPage: target.pathname === "/login/reset",
    nextPath: safeAuthPath(target.searchParams.get("next")),
    demo: target.searchParams.get("demo") === "colors",
  }
}

export async function GET(request: NextRequest) {
  const origin = authRequestOrigin(request.url, request.headers.get("host"))
  const code = request.nextUrl.searchParams.get("code")
  const next = safeAuthPath(request.nextUrl.searchParams.get("next"))
  const recovery = request.nextUrl.searchParams.get("flow") === "recovery"
  const destination = recoveryDestination(next)
  // An expired, reused or wrong-browser reset link returns to the request step, not the Google error.
  const failure = recovery
    ? new URL(passwordFlowPath("/login/forgot", destination.nextPath, destination.demo, { error: "expired" }), origin)
    : new URL("/login?error=google", origin)

  if (code && isSupabaseServerConfigured()) {
    const client = await createSupabaseServerClient()
    const { data, error } = await client.auth.exchangeCodeForSession(code)
    if (!error) {
      const { data: { user } } = await client.auth.getUser()
      // Supabase records which request minted the code, so a Google sign-in can never open the reset page.
      // The field is returned at runtime but is missing from the published response type.
      const redirectType = (data as { redirectType?: string | null } | null)?.redirectType
      const fromResetEmail = recovery && redirectType === "recovery" && destination.isResetPage
      const accessPath = fromResetEmail ? destination.nextPath : next
      if (!user || !await canSignInToDashboard(user, accessPath)) {
        await client.auth.signOut({ scope: "local" })
        const response = NextResponse.redirect(new URL("/login?error=invitation_required", origin))
        response.cookies.delete("pe_auth")
        response.cookies.delete(DEMO_AUTH_COOKIE)
        return response
      }
      if (recovery && !fromResetEmail) {
        await client.auth.signOut({ scope: "local" })
        return NextResponse.redirect(failure)
      }
      const response = NextResponse.redirect(new URL(next, origin))
      response.cookies.delete("pe_auth")
      response.cookies.delete(DEMO_AUTH_COOKIE)
      if (fromResetEmail) {
        const token = await issuePasswordRecoveryToken(user.id)
        if (!token) {
          await client.auth.signOut({ scope: "local" })
          return NextResponse.redirect(failure)
        }
        response.cookies.set(PASSWORD_RECOVERY_COOKIE, token, {
          httpOnly: true,
          sameSite: "lax",
          path: "/",
          maxAge: PASSWORD_RECOVERY_LIFETIME_MS / 1000,
          secure: process.env.NODE_ENV === "production",
        })
      }
      return response
    }
  }
  return NextResponse.redirect(failure)
}
