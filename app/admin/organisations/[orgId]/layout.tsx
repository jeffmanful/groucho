import { Suspense, type ReactNode } from "react"
import { AdminOrganisationShell } from "@/components/admin/AdminShell"
import { ShellSkeleton } from "@/components/admin/Skeletons"
import { dashboardOrganisation, dashboardRememberedProject } from "@/lib/admin-dashboard-data"

async function OrganisationData({ children, params }: {
  children: ReactNode
  params: Promise<{ orgId: string }>
}) {
  const { orgId } = await params
  const [{ summary, error }, rememberedProject] = await Promise.all([dashboardOrganisation(orgId), dashboardRememberedProject(orgId)])
  return <AdminOrganisationShell orgId={orgId} summary={summary} error={error} rememberedProject={rememberedProject}>{children}</AdminOrganisationShell>
}

export default function OrganisationLayout(props: {
  children: ReactNode
  params: Promise<{ orgId: string }>
}) {
  return <Suspense fallback={<ShellSkeleton />}><OrganisationData {...props} /></Suspense>
}
