import { NextRequest } from "next/server"
import { createTriageAction, listTriageActions } from "@/lib/submission-triage/store"
import {
  computeSubmissionStatuses,
  parseTriageActionInput,
} from "@/lib/submission-triage/types"
import { authorizeSubmissionsRequest, noStoreJson } from "@/lib/submission-triage/v1-auth"

export async function GET(req: NextRequest) {
  const auth = await authorizeSubmissionsRequest(req)
  if (!auth.ok) return auth.response
  const { organisationId, projectId } = auth.context

  try {
    const actions = await listTriageActions(organisationId, projectId)
    return noStoreJson({
      actions,
      submissionStatuses: computeSubmissionStatuses(actions),
    })
  } catch (error) {
    console.error("v1 triage actions list:", error)
    return noStoreJson({ error: "Database error" }, { status: 500 })
  }
}

export async function POST(req: NextRequest) {
  const auth = await authorizeSubmissionsRequest(req)
  if (!auth.ok) return auth.response
  const { organisationId, projectId, apiKeyId } = auth.context

  const body = await req.json().catch(() => null)
  const parsed = parseTriageActionInput(body)
  if (!parsed.ok) {
    return noStoreJson({ error: parsed.error }, { status: 400 })
  }

  try {
    const action = await createTriageAction({
      organisationId,
      projectId,
      ...parsed.value,
      actorId: parsed.value.actorId ?? `api-key:${apiKeyId}`,
    })
    const actions = await listTriageActions(organisationId, projectId)
    return noStoreJson(
      {
        action,
        submissionStatuses: computeSubmissionStatuses(actions),
      },
      { status: 201 },
    )
  } catch (error) {
    console.error("v1 triage actions post:", error)
    return noStoreJson({ error: "Database error" }, { status: 500 })
  }
}
