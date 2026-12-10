import { legacyPlatformEnabled } from "@/lib/platform-admin-access"
import { dashboardAccess, type DashboardUser } from "@/lib/dashboard-access"
import { createServerClient, type CookieOptions } from "@supabase/ssr"
import { NextRequest, NextResponse } from "next/server"
import {
  DEMO_AUTH_COOKIE,
  isDemoTesterEmail,
  verifyDemoToken,
} from "@/lib/colors-demo-token"
import { METHOD_HEADER } from "@/lib/admin-cache-header"
import { ACTOR_HEADER, signActor, type SignedActor } from "@/lib/admin-actor-header"

const PUBLIC_PATHS = [
  "/login",
  "/api/auth/",
  "/api/cron/",
  "/invite",
  "/api/invitations/",
  "/signup",
  "/api/organisations/signup",
]
const STATIC_PREFIXES = ["/_next/", "/favicon.ico", "/fonts/"]
const REQUEST_ID_HEADER = "x-request-id"

type ProxyAuthClient = {
  getUser(): Promise<{ data: { user: DashboardUser | null } }>
}

function authFailure(req: NextRequest, invitationRequired = false) {
  const { pathname, search } = req.nextUrl
  if (pathname.startsWith("/api/") || pathname.startsWith("/v1/")) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }
  const loginUrl = new URL("/login", req.url)
  if (invitationRequired) loginUrl.searchParams.set("error", "invitation_required")
  loginUrl.searchParams.set(
    "next",
    pathname === "/" ? "/admin" : `${pathname}${search}`,
  )
  if (pathname === "/demo/colors") loginUrl.searchParams.set("demo", "colors")
  return NextResponse.redirect(loginUrl)
}

function getRequestIdFromHeaders(headers: Headers): string | undefined {
  const requestId = headers.get(REQUEST_ID_HEADER)?.trim()
  if (requestId) return requestId
  const correlationId = headers.get("x-correlation-id")?.trim()
  if (correlationId) return correlationId
  return undefined
}

/** Passes on who is signed in, so the page or route does not have to check again, and whether this is a change or a read.
    Both values are written here from the real request, replacing anything the browser sent under those names. */
async function nextAsActor(req: NextRequest, actor: SignedActor, secret: string): Promise<NextResponse> {
  const requestHeaders = new Headers(req.headers)
  requestHeaders.set(METHOD_HEADER, req.method)
  requestHeaders.set(ACTOR_HEADER, await signActor(actor, secret))
  return NextResponse.next({ request: { headers: requestHeaders } })
}

function nextWithRequestId(req: NextRequest): NextResponse {
  const id = getRequestIdFromHeaders(req.headers) ?? crypto.randomUUID()
  const requestHeaders = new Headers(req.headers)
  requestHeaders.set(REQUEST_ID_HEADER, id)
  const res = NextResponse.next({ request: { headers: requestHeaders } })
  res.headers.set(REQUEST_ID_HEADER, id)
  return res
}

async function verifyPeAuthEmail(
  token: string,
  secret: string,
): Promise<string | null> {
  try {
    const [payloadB64, sigB64] = token.split(".")
    if (!payloadB64 || !sigB64) return null

    const key = await crypto.subtle.importKey(
      "raw",
      new TextEncoder().encode(secret),
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["verify"],
    )

    const sigBytes = Uint8Array.from(
      atob(sigB64.replace(/-/g, "+").replace(/_/g, "/")),
      (c) => c.charCodeAt(0),
    )
    const valid = await crypto.subtle.verify(
      "HMAC",
      key,
      sigBytes,
      new TextEncoder().encode(payloadB64),
    )
    if (!valid) return null

    const payload = atob(payloadB64.replace(/-/g, "+").replace(/_/g, "/"))
    const [email] = payload.split("|")
    return email || null
  } catch {
    return null
  }
}

function isAllowedPlatformEmail(email: string): boolean {
  const normalized = email.trim().toLowerCase()
  if (isDemoTesterEmail(normalized)) return false
  const allowed = (process.env.ALLOWED_EMAILS || "")
    .split(",")
    .map((e) => e.trim().toLowerCase())
  return allowed.includes(normalized)
}

export async function proxy(req: NextRequest) {
  const { pathname } = req.nextUrl

  if (pathname === "/demos") return NextResponse.next()
  if (pathname.startsWith("/demos/")) {
    const tester = await verifyDemoToken(
      req.cookies.get(DEMO_AUTH_COOKIE)?.value,
      "tester",
    )
    if (tester) return nextWithRequestId(req)
    const login = new URL("/demos", req.url)
    login.searchParams.set("next", `${pathname}${req.nextUrl.search}`)
    return NextResponse.redirect(login)
  }

  if (STATIC_PREFIXES.some((p) => pathname.startsWith(p)))
    return NextResponse.next()

  /** Public API + legacy chat/access: trace id + auth only via route (API key), not session cookie. */
  if (
    pathname.startsWith("/v1/") ||
    pathname === "/api/chat" ||
    pathname === "/api/access" ||
    pathname === "/api/onboarding/start"
  ) {
    return nextWithRequestId(req)
  }

  if (PUBLIC_PATHS.some((p) => pathname.startsWith(p)))
    return NextResponse.next()

  const isPublicDocsEnabled =
    process.env.GROUCHO_PUBLIC_DOCS === "true" ||
    process.env.GROUCHO_PUBLIC_DOCS === "1"
  if (
    isPublicDocsEnabled &&
    (pathname === "/docs" ||
      pathname.startsWith("/docs/") ||
      pathname === "/api/openapi")
  ) {
    return nextWithRequestId(req)
  }

  if (pathname.startsWith("/demo/project/") || pathname === "/api/demo/project" ||
    (pathname.startsWith("/api/demo/colors/") && req.headers.has("x-groucho-project-demo"))) {
    // Each demo handler validates the project link before loading project details or sessions.
    const response = nextWithRequestId(req)
    response.headers.set("Referrer-Policy", "no-referrer")
    response.headers.set("Cache-Control", "private, no-store")
    return response
  }

  if ((pathname === "/demo/colors" && !req.nextUrl.searchParams.has("personaId") && !req.nextUrl.searchParams.has("orgId")) || pathname.startsWith("/api/demo/colors/")) {
    const tester = await verifyDemoToken(
      req.cookies.get(DEMO_AUTH_COOKIE)?.value,
      "tester",
    )
    if (tester) return nextWithRequestId(req)
    return authFailure(req)
  }

  const secret = process.env.AUTH_SECRET
  if (!secret) {
    console.error("AUTH_SECRET env var is not set")
    return authFailure(req)
  }

  const token = req.cookies.get("pe_auth")?.value
  if (token) {
    const email = await verifyPeAuthEmail(token, secret)
    if (
      email &&
      isAllowedPlatformEmail(email) &&
      (await legacyPlatformEnabled(email))
    ) {
      return nextAsActor(req, { kind: "platform", email }, secret)
    }
  }

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL || ""
  const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
  if (url && anon) {
    // A refreshed session is written to the response once we know the request may continue.
    const refreshed: { name: string; value: string; options: CookieOptions }[] = []
    const supabase = createServerClient(url, anon, {
      cookies: {
        getAll() {
          return req.cookies.getAll()
        },
        setAll(
          cookiesToSet: {
            name: string
            value: string
            options: CookieOptions
          }[],
        ) {
          refreshed.push(...cookiesToSet)
        },
      },
    })
    const auth = supabase.auth as unknown as ProxyAuthClient
    const {
      data: { user },
    } = await auth.getUser()
    if (user) {
      const access = await dashboardAccess(user)
      if (!access) return authFailure(req, true)
      const res = await nextAsActor(req, access === "platform"
        ? { kind: "platform", email: user.email! }
        : { kind: "member", userId: user.id, email: user.email! }, secret)
      refreshed.forEach(({ name, value, options }) => res.cookies.set(name, value, options))
      return res
    }
  }

  if (token) {
    const clear = authFailure(req)
    clear.cookies.delete("pe_auth")
    return clear
  }

  return authFailure(req)
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
}
