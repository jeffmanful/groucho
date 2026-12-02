import Link from "next/link"
import { redirect } from "next/navigation"
import { dashboardNavigation } from "@/lib/admin-dashboard-data"

/** Keep old conversation links working inside the organisation's shared project context. */
export default async function AdminSessionsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  const [data, search] = await Promise.all([dashboardNavigation(), searchParams])
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(search)) {
    if (Array.isArray(value)) value.forEach((entry) => params.append(key, entry))
    else if (value !== undefined) params.set(key, value)
  }

  const requested = params.get("project")
  const organisation = requested
    ? data?.organisations.find((org) => org.projects.some((project) => project.id === requested))
    : data?.organisations.length === 1 ? data.organisations[0] : null

  if (organisation) {
    redirect(`/admin/organisations/${organisation.id}/integrations/conversations${params.size ? `?${params}` : ""}`)
  }
  return <div style={{ padding: 32 }}>
    {data ? <>
      <h1>{requested ? "Project unavailable" : "Choose an organisation"}</h1>
      <Link href="/admin">Open organisations</Link>
    </> : <p role="alert">The workspace could not be loaded.</p>}
  </div>
}
