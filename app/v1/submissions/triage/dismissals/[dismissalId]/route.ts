import { NextRequest, NextResponse } from "next/server"
import { deleteTriageDismissal } from "@/lib/submission-triage/store"
import { authorizeSubmissionsRequest, noStoreJson } from "@/lib/submission-triage/v1-auth"

export async function DELETE(
  req: NextRequest,
  { params }: { params: Promise<{ dismissalId: string }> },
) {
  const auth = await authorizeSubmissionsRequest(req)
  if (!auth.ok) return auth.response
  const { organisationId, projectId } = auth.context
  const { dismissalId } = await params

  try {
    const deleted = await deleteTriageDismissal(organisationId, projectId, dismissalId)
    if (!deleted) {
      return noStoreJson({ error: "Dismissal not found" }, { status: 404 })
    }
    return new NextResponse(null, {
      status: 204,
      headers: { "Cache-Control": "no-store" },
    })
  } catch (error) {
    console.error("v1 triage dismissal delete:", error)
    return noStoreJson({ error: "Database error" }, { status: 500 })
  }
}
