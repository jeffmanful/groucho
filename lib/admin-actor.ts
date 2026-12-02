import {
  legacyPlatformEnabled,
} from "@/lib/platform-admin-access"
import { dashboardAccess } from "@/lib/dashboard-access"
import { cookies, headers } from "next/headers"
import { ACTOR_HEADER, readSignedActor } from "@/lib/admin-actor-header"
import { verifyPeAuthEmail, isAllowedPlatformEmail } from "@/lib/pe-auth"
import {
  createSupabaseServerClient,
  isSupabaseServerConfigured,
} from "@/lib/supabase-server"

export type AdminActor =
  | { kind: "platform"; email: string }
  | { kind: "member"; userId: string; email: string | null }

/**
 * Platform operator (`pe_auth` + allowlist) takes precedence over Supabase session.
 * Supabase identities require an existing membership or an active platform grant.
 */
export async function resolveAdminActor(): Promise<AdminActor | null> {
  const secret = process.env.AUTH_SECRET
  // The proxy runs the checks below before a dashboard request gets here, and signs its answer.
  const vouched = await readSignedActor((await headers()).get(ACTOR_HEADER), secret)
  if (vouched) return vouched

  const cookieStore = await cookies()
  const token = cookieStore.get("pe_auth")?.value
  if (token && secret) {
    const email = await verifyPeAuthEmail(token, secret)
    if (
      email &&
      isAllowedPlatformEmail(email) &&
      (await legacyPlatformEnabled(email))
    ) {
      return { kind: "platform", email }
    }
  }

  if (!isSupabaseServerConfigured()) {
    return null
  }

  const supabase = await createSupabaseServerClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (user?.id) {
    const access = await dashboardAccess(user)
    if (access === "platform") return { kind: "platform", email: user.email! }
    if (access === "member") return { kind: "member", userId: user.id, email: user.email! }
  }

  return null
}
