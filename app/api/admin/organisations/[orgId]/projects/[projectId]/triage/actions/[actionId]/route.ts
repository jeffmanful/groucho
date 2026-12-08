import { NextResponse } from "next/server"
import { projectRoute, serverError } from "@/lib/admin-project-route"
import {
  deleteTriageAction,
  listTriageActions,
  updateTriageAction,
} from "@/lib/submission-triage/store"
import {
  computeSubmissionStatuses,
  parseTriageActionPatch,
} from "@/lib/submission-triage/types"
import { noStoreJson } from "@/lib/submission-triage/v1-auth"

export async function PATCH(
  req: Request,
  {
    params,
  }: { params: Promise<{ orgId: string; projectId: string; actionId: string }> },
) {
  const route = await projectRoute(params, "member")
  if (!route.ok) return route.response
  const { orgId, projectId } = route.value
  const { actionId } = await params

  const body = await req.json().catch(() => null)
  const parsed = parseTriageActionPatch(body)
  if (!parsed.ok) {
    return noStoreJson({ error: parsed.error }, { status: 400 })
  }

  try {
    const updated = await updateTriageAction(orgId, projectId, actionId, parsed.value)
    if (!updated.ok) {
      return noStoreJson({ error: updated.error }, { status: 400 })
    }
    if (!updated.action) {
      return noStoreJson({ error: "Action not found" }, { status: 404 })
    }
    const actions = await listTriageActions(orgId, projectId)
    return noStoreJson({
      action: updated.action,
      submissionStatuses: computeSubmissionStatuses(actions),
    })
  } catch (error) {
    return serverError("admin triage action patch:", error)
  }
}

export async function DELETE(
  _req: Request,
  {
    params,
  }: { params: Promise<{ orgId: string; projectId: string; actionId: string }> },
) {
  const route = await projectRoute(params, "member")
  if (!route.ok) return route.response
  const { orgId, projectId } = route.value
  const { actionId } = await params

  try {
    const deleted = await deleteTriageAction(orgId, projectId, actionId)
    if (!deleted) {
      return noStoreJson({ error: "Action not found" }, { status: 404 })
    }
    return new NextResponse(null, {
      status: 204,
      headers: { "Cache-Control": "no-store" },
    })
  } catch (error) {
    return serverError("admin triage action delete:", error)
  }
}
