import { NextResponse } from "next/server"
import { projectRoute, serverError } from "@/lib/admin-project-route"
import { deleteTriageDismissal } from "@/lib/submission-triage/store"
import { noStoreJson } from "@/lib/submission-triage/v1-auth"

export async function DELETE(
  _req: Request,
  {
    params,
  }: { params: Promise<{ orgId: string; projectId: string; dismissalId: string }> },
) {
  const route = await projectRoute(params, "member")
  if (!route.ok) return route.response
  const { orgId, projectId } = route.value
  const { dismissalId } = await params

  try {
    const deleted = await deleteTriageDismissal(orgId, projectId, dismissalId)
    if (!deleted) {
      return noStoreJson({ error: "Dismissal not found" }, { status: 404 })
    }
    return new NextResponse(null, {
      status: 204,
      headers: { "Cache-Control": "no-store" },
    })
  } catch (error) {
    return serverError("admin triage dismissal delete:", error)
  }
}
