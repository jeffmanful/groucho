import { NextRequest, NextResponse } from "next/server"
import {
  deleteTriageAction,
  listTriageActions,
  updateTriageAction,
} from "@/lib/submission-triage/store"
import {
  computeSubmissionStatuses,
  parseTriageActionPatch,
} from "@/lib/submission-triage/types"
import { authorizeSubmissionsRequest, noStoreJson } from "@/lib/submission-triage/v1-auth"

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ actionId: string }> },
) {
  const auth = await authorizeSubmissionsRequest(req)
  if (!auth.ok) return auth.response
  const { organisationId, projectId } = auth.context
  const { actionId } = await params

  const body = await req.json().catch(() => null)
  const parsed = parseTriageActionPatch(body)
  if (!parsed.ok) {
    return noStoreJson({ error: parsed.error }, { status: 400 })
  }

  try {
    const updated = await updateTriageAction(organisationId, projectId, actionId, parsed.value)
    if (!updated.ok) {
      return noStoreJson({ error: updated.error }, { status: 400 })
    }
    if (!updated.action) {
      return noStoreJson({ error: "Action not found" }, { status: 404 })
    }
    const actions = await listTriageActions(organisationId, projectId)
    return noStoreJson({
      action: updated.action,
      submissionStatuses: computeSubmissionStatuses(actions),
    })
  } catch (error) {
    console.error("v1 triage action patch:", error)
    return noStoreJson({ error: "Database error" }, { status: 500 })
  }
}

export async function DELETE(
  req: NextRequest,
  { params }: { params: Promise<{ actionId: string }> },
) {
  const auth = await authorizeSubmissionsRequest(req)
  if (!auth.ok) return auth.response
  const { organisationId, projectId } = auth.context
  const { actionId } = await params

  try {
    const deleted = await deleteTriageAction(organisationId, projectId, actionId)
    if (!deleted) {
      return noStoreJson({ error: "Action not found" }, { status: 404 })
    }
    return new NextResponse(null, {
      status: 204,
      headers: { "Cache-Control": "no-store" },
    })
  } catch (error) {
    console.error("v1 triage action delete:", error)
    return noStoreJson({ error: "Database error" }, { status: 500 })
  }
}
