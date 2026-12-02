import { Suspense } from "react"
import { ApplicationsSkeleton } from "@/components/admin/Skeletons"
import { ApplicationsWorkspace } from "@/components/admin/applications/ApplicationsWorkspace"
import { ProjectOverviewProvider } from "@/components/admin/dashboard/ProjectOverviewContext"
import { buildAdminApplicationsPage } from "@/lib/admin-applications-page"
import { dashboardDeliveryWarning, dashboardProject, dashboardProjectOverview } from "@/lib/admin-dashboard-data"
import { initialApplicationFilters, queryString } from "@/lib/applications-source"

type Props = {
  params: Promise<{ orgId: string }>
  searchParams: Promise<{ project?: string | string[]; queue?: string | string[]; sort?: string | string[] }>
}

async function Applications({ params, searchParams }: Props) {
  const [{ orgId }, search] = await Promise.all([params, searchParams])
  const project = await dashboardProject(orgId, typeof search.project === "string" ? search.project : undefined)
  if (!project) {
    return <ProjectOverviewProvider><ApplicationsWorkspace organisationId={orgId} /></ProjectOverviewProvider>
  }

  const filters = initialApplicationFilters(
    typeof search.queue === "string" ? search.queue : null,
    typeof search.sort === "string" ? search.sort : null,
  )
  const query = queryString(filters)
  const [overview, page, deliveryWarning] = await Promise.all([
    dashboardProjectOverview(orgId, project),
    buildAdminApplicationsPage({
      organisationId: orgId, projectId: project.id, settings: project.settings, search: new URLSearchParams(query),
    }).catch((error: unknown) => {
      console.error("admin applications:", error)
      return null
    }),
    dashboardDeliveryWarning(project.id),
  ])
  return (
    <ProjectOverviewProvider key={project.id} initial={overview}>
      <ApplicationsWorkspace organisationId={orgId} initial={{ projectId: project.id, query, page, deliveryWarning }} />
    </ProjectOverviewProvider>
  )
}

export default function OrganisationApplicationsPage(props: Props) {
  return <Suspense fallback={<ApplicationsSkeleton />}><Applications {...props} /></Suspense>
}
