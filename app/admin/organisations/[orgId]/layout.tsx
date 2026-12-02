import { Suspense, type ReactNode } from "react"
import { AdminOrganisationShell } from "@/components/admin/AdminShell"
import { dashboardOrganisation } from "@/lib/admin-dashboard-data"

async function OrganisationData({ children, params }: {
  children: ReactNode
  params: Promise<{ orgId: string }>
}) {
  const { orgId } = await params
  const { summary, error } = await dashboardOrganisation(orgId)
  return <AdminOrganisationShell orgId={orgId} summary={summary} error={error}>{children}</AdminOrganisationShell>
}

export default function OrganisationLayout(props: {
  children: ReactNode
  params: Promise<{ orgId: string }>
}) {
  return <Suspense fallback={<p role="status">Loading organisation…</p>}><OrganisationData {...props} /></Suspense>
}
