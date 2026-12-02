import { headers } from "next/headers"
import { revalidateTag, unstable_cache } from "next/cache"

/* The dashboard's slow reads are kept for a short time and dropped as soon as someone changes the organisation.
   Applicants also change these figures from outside the dashboard, so the lifetime stays short. */
const LIFETIME_SECONDS = 30
const WORKSPACE_TAG = "dashboard-workspace"
import { METHOD_HEADER } from "@/lib/admin-cache-header"

function organisationTag(orgId: string) {
  return `dashboard-org:${orgId}`
}

/** Keeps a dashboard read for a short time. `key` must name everything the result depends on. */
export function dashboardCached<T>(key: string[], orgId: string | null, load: () => Promise<T>): Promise<T> {
  return unstable_cache(load, ["dashboard", ...key], {
    revalidate: LIFETIME_SECONDS,
    tags: orgId ? [WORKSPACE_TAG, organisationTag(orgId)] : [WORKSPACE_TAG],
  })()
}

/** Drops what is kept for an organisation, or for every organisation when none is given. */
export function forgetDashboard(orgId?: string) {
  try {
    revalidateTag(orgId ? organisationTag(orgId) : WORKSPACE_TAG, { expire: 0 })
  } catch {
    // Outside a request (scripts, tests) there is nothing kept to drop.
  }
}

/** Called from the access checks every admin route runs: a write to an organisation drops what is kept for it. */
export async function forgetDashboardOnChange(orgId?: string) {
  let method: string | null = null
  try {
    method = (await headers()).get(METHOD_HEADER)
  } catch {
    return
  }
  if (!method || method === "GET" || method === "HEAD" || method === "OPTIONS") return
  forgetDashboard(orgId)
  // Names, roles and the list of organisations also appear in the navigation.
  if (orgId) forgetDashboard()
}
