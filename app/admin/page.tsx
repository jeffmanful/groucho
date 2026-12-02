import { Suspense } from "react"
import { redirect } from "next/navigation"
import { OrganisationsSkeleton } from "@/components/admin/Skeletons"
import { OrganisationsHome } from "@/components/admin/dashboard/OrganisationsHome"
import { dashboardActor } from "@/lib/admin-dashboard-data"
import { buildOrganisationSummaries } from "@/lib/organisation-summary"

async function Organisations() {
  const actor = await dashboardActor()
  if (!actor) redirect("/login")
  const isPlatform = actor.kind === "platform"
  const organisations = await buildOrganisationSummaries(actor).catch((error: unknown) => {
    console.error("admin organisation directory:", error)
    return null
  })
  if (!organisations) return <OrganisationsHome result={{ error: "Organisations could not be loaded." }} />
  if (!isPlatform && organisations.length === 1) redirect(`/admin/organisations/${organisations[0].id}`)
  return <OrganisationsHome result={{ data: { isPlatform, organisations } }} />
}

export default function AdminHomePage() {
  return <Suspense fallback={<OrganisationsSkeleton />}><Organisations /></Suspense>
}
