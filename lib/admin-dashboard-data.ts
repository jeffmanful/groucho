import { cache } from "react"
import { cookies } from "next/headers"
import { dashboardCached } from "@/lib/admin-cache"
import { buildAdminOverview } from "@/lib/admin-overview"
import { resolveAdminActor } from "@/lib/admin-actor"
import { fetchOrgRole } from "@/lib/org-access"
import { buildOrganisationSummary } from "@/lib/organisation-summary"
import { buildProjectOverview } from "@/lib/project-overview"
import { parseProjectType } from "@/lib/project-settings"
import { projectCookieName, resolveProjectSelection } from "@/lib/admin-project-selection"
import { supabase } from "@/lib/supabase"

export const dashboardActor = cache(resolveAdminActor)

export const dashboardNavigation = cache(async () => {
  const actor = await dashboardActor()
  if (!actor) return null
  try {
    // What a person sees depends only on who they are.
    const identity = actor.kind === "platform" ? `platform:${actor.email}` : `member:${actor.userId}:${actor.email}`
    return await dashboardCached(["navigation", identity], null, () => buildAdminOverview(actor, { includeActivity: false }))
  } catch (error) {
    console.error("admin navigation:", error)
    return null
  }
})

export const dashboardOrganisationAccess = cache(async (orgId: string) => {
  const actor = await dashboardActor()
  if (!actor) return null
  const role = actor.kind === "platform" ? "platform" as const : await fetchOrgRole(actor.userId, orgId)
  return role ? { actor, role } : null
})

export const dashboardOrganisation = cache(async (orgId: string) => {
  const access = await dashboardOrganisationAccess(orgId)
  if (!access) return { summary: null, error: "You do not have access to this organisation." }
  try {
    // With the role given, the summary is the same for everyone who holds that role.
    const summary = await dashboardCached(["organisation", orgId, access.role], orgId,
      () => buildOrganisationSummary(access.actor, orgId, { detail: true, role: access.role }))
    return { summary, error: summary ? null : "This organisation could not be found." }
  } catch (error) {
    console.error("admin organisation:", error)
    return { summary: null, error: "This organisation could not be loaded." }
  }
})

/** The project this browser last opened in the organisation, when it has told us. */
export const dashboardRememberedProject = cache(async (orgId: string) =>
  (await cookies()).get(projectCookieName(orgId))?.value || null)

/** Explicit project URLs can load their own data alongside the organisation summary. */
export const dashboardProject = cache(async (orgId: string, requested: string | undefined) => {
  let projectId = requested
  if (!projectId) {
    const [{ summary }, remembered] = await Promise.all([dashboardOrganisation(orgId), dashboardRememberedProject(orgId)])
    const selectable = summary?.projects.filter((project) => !project.archived && project.projectType !== "ticket_access") ?? []
    // The same choice the browser makes: the remembered project, or the only one.
    projectId = resolveProjectSelection(selectable, null, remembered).project?.id
    if (!projectId) return null
  }

  if (!await dashboardOrganisationAccess(orgId)) return null
  const { data, error } = await supabase.from("projects")
    .select("id, name, settings").eq("organisation_id", orgId).eq("id", projectId).maybeSingle()
  if (error?.code === "22P02") return null
  if (error) {
    console.error("admin project:", error)
    return null
  }
  if (!data || data.settings?.archived === true || parseProjectType(data.settings) === "ticket_access") return null
  return data
})

export async function dashboardProjectOverview(orgId: string, project: { id: string; settings: unknown }) {
  try {
    // The settings are part of the key, so an edited project is never served from an older entry.
    const data = await dashboardCached(["project-overview", orgId, project.id, JSON.stringify(project.settings ?? null)], orgId,
      () => buildProjectOverview(orgId, project.id, { settings: project.settings }))
    return { projectId: project.id, data }
  } catch (error) {
    console.error("admin project overview:", error)
    return undefined
  }
}

/** The review page only needs to know whether to show the delivery warning. */
export async function dashboardDeliveryWarning(projectId: string): Promise<boolean | undefined> {
  const since = new Date(Date.now() - 30 * 86_400_000).toISOString()
  const { data, error } = await supabase.from("webhook_deliveries")
    .select("id, webhooks!inner(id)")
    .eq("webhooks.project_id", projectId)
    .eq("status", "failed").gte("created_at", since).limit(1)
  return error ? undefined : Boolean(data?.length)
}
