import { Suspense } from "react"
import { ApplicationSkeleton } from "@/components/admin/Skeletons"
import { ApplicationDecision } from "@/components/admin/client/ApplicationDecision"
import { ProjectOverviewProvider } from "@/components/admin/dashboard/ProjectOverviewContext"
import { buildAdminApplication, buildAdminApplicationHistory, buildAdminSessionTranscript } from "@/lib/admin-application-detail"
import { dashboardOrganisationAccess, dashboardProject, dashboardProjectOverview } from "@/lib/admin-dashboard-data"

type Props = { params: Promise<{ orgId: string; projectId: string; sessionId: string }> }

async function Application({ params }: Props) {
  const scope = await params
  const { orgId, projectId, sessionId } = scope
  const [access, project] = await Promise.all([dashboardOrganisationAccess(orgId), dashboardProject(orgId, projectId)])
  if (!access || !project) {
    return <ProjectOverviewProvider><ApplicationDecision key={sessionId} projectId={projectId} sessionId={sessionId} /></ProjectOverviewProvider>
  }

  const [overview, value, transcript, history] = await Promise.all([
    dashboardProjectOverview(orgId, project),
    buildAdminApplication(scope, access.role, project).catch(() => null),
    buildAdminSessionTranscript(scope).catch(() => null),
    buildAdminApplicationHistory(scope).catch(() => null),
  ])
  const detail = transcript ? {
    messages: transcript.messages.flatMap(({ id, role, content, sent_at }) =>
      role === "user" || role === "assistant" ? [{ id, role, content, sent_at }] : [],
    ),
    reviewerReport: transcript.reviewerReport,
    assessment: transcript.assessment,
  } : null

  return (
    <ProjectOverviewProvider key={projectId} initial={overview}>
      <ApplicationDecision key={sessionId} projectId={projectId} sessionId={sessionId}
        initial={value ? { value, detail, history } : undefined} />
    </ProjectOverviewProvider>
  )
}

export default function ApplicationPage(props: Props) {
  return <Suspense fallback={<ApplicationSkeleton />}><Application {...props} /></Suspense>
}
