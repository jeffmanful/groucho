import { NextResponse } from "next/server"
import { forgetDashboard } from "@/lib/admin-cache"
import { projectRoute, serverError } from "@/lib/admin-project-route"
import { buildProjectOverview } from "@/lib/project-overview"

export async function GET(_req: Request, { params }: { params: Promise<{ orgId: string; projectId: string }> }) {
  const route = await projectRoute(params, "member")
  if (!route.ok) return route.response
  try {
    const overview = await buildProjectOverview(route.value.orgId, route.value.projectId)
    // The dashboard asks here after a change, so the next page load must not get an older copy.
    forgetDashboard(route.value.orgId)
    return NextResponse.json(overview)
  } catch (error) { return serverError("project overview:", error) }
}
