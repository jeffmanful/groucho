import { Suspense } from "react"
import { ProjectOverviewSkeleton } from "@/components/admin/Skeletons"
import { ProjectOverview } from "@/components/admin/dashboard/ProjectOverview"
import { ProjectOverviewProvider } from "@/components/admin/dashboard/ProjectOverviewContext"
import { dashboardProject, dashboardProjectOverview } from "@/lib/admin-dashboard-data"

type Props = {
  params: Promise<{ orgId: string }>
  searchParams: Promise<{ project?: string | string[] }>
}

async function Overview({ params, searchParams }: Props) {
  const [{ orgId }, { project: requested }] = await Promise.all([params, searchParams])
  const project = await dashboardProject(orgId, typeof requested === "string" ? requested : undefined)
  const initial = project ? await dashboardProjectOverview(orgId, project) : undefined
  return <ProjectOverviewProvider key={project?.id} initial={initial}><ProjectOverview /></ProjectOverviewProvider>
}

export default function ProjectOverviewPage(props: Props) {
  return <Suspense fallback={<ProjectOverviewSkeleton />}><Overview {...props} /></Suspense>
}
