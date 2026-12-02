import { Suspense, type ReactNode } from "react"
import { redirect } from "next/navigation"
import { AdminFeedbackProvider } from "@/components/admin/AdminFeedback"
import { AdminRootShell } from "@/components/admin/AdminShell"
import { AdminWorkspaceProvider } from "@/components/admin/AdminWorkspace"
import { dashboardActor, dashboardNavigation } from "@/lib/admin-dashboard-data"

async function AdminData({ children }: { children: ReactNode }) {
  const actor = await dashboardActor()
  if (!actor) redirect("/login")
  const data = await dashboardNavigation()
  return (
    <AdminWorkspaceProvider data={data} error={data ? null : "The workspace could not be loaded."}>
      <AdminFeedbackProvider>
        <AdminRootShell>{children}</AdminRootShell>
      </AdminFeedbackProvider>
    </AdminWorkspaceProvider>
  )
}

export default function AdminLayout({ children }: { children: ReactNode }) {
  return <Suspense fallback={<p role="status">Loading dashboard…</p>}><AdminData>{children}</AdminData></Suspense>
}
