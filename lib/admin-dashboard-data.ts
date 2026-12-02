import { cache } from "react"
import { buildAdminOverview } from "@/lib/admin-overview"
import { resolveAdminActor } from "@/lib/admin-actor"
import { fetchOrgRole } from "@/lib/org-access"
import { buildOrganisationSummary } from "@/lib/organisation-summary"
import { buildProjectOverview } from "@/lib/project-overview"
import { parseProjectType } from "@/lib/project-settings"
import { supabase } from "@/lib/supabase"

export const dashboardActor = cache(resolveAdminActor)

export const dashboardNavigation = cache(async () => {
  const actor = await dashboardActor()
  if (!actor) return null
  try {
    return await buildAdminOverview(actor, { includeActivity: false })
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
    const summary = await buildOrganisationSummary(access.actor, orgId, { detail: true, role: access.role })
    return { summary, error: summary ? null : "This organisation could not be found." }
  } catch (error) {
    console.error("admin organisation:", error)
    return { summary: null, error: "This organisation could not be loaded." }
  }
})

/** Explicit project URLs can load their own data alongside the organisation summary. */
export const dashboardProject = cache(async (orgId: string, requested: string | undefined) => {
  let projectId = requested
  if (!projectId) {
    const { summary } = await dashboardOrganisation(orgId)
    const selectable = summary?.projects.filter((project) => !project.archived && project.projectType !== "ticket_access")
    // Other defaults depend on the visitor's remembered browser selection.
    if (selectable?.length !== 1) return null
    projectId = selectable[0].id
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
    return { projectId: project.id, data: await buildProjectOverview(orgId, project.id, { settings: project.settings }) }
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
