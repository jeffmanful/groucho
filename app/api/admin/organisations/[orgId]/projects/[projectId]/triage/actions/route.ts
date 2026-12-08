import { projectRoute, serverError } from "@/lib/admin-project-route"
import { createTriageAction, listTriageActions } from "@/lib/submission-triage/store"
import {
  computeSubmissionStatuses,
  parseTriageActionInput,
} from "@/lib/submission-triage/types"
import { noStoreJson } from "@/lib/submission-triage/v1-auth"

export async function POST(
  req: Request,
  { params }: { params: Promise<{ orgId: string; projectId: string }> },
) {
  const route = await projectRoute(params, "member")
  if (!route.ok) return route.response
  const { orgId, projectId, actor } = route.value

  const body = await req.json().catch(() => null)
  const parsed = parseTriageActionInput(body)
  if (!parsed.ok) {
    return noStoreJson({ error: parsed.error }, { status: 400 })
  }

  try {
    const action = await createTriageAction({
      organisationId: orgId,
      projectId,
      ...parsed.value,
      actorId: parsed.value.actorId ?? actor.email,
    })
    const actions = await listTriageActions(orgId, projectId)
    return noStoreJson(
      {
        action,
        submissionStatuses: computeSubmissionStatuses(actions),
      },
      { status: 201 },
    )
  } catch (error) {
    return serverError("admin triage action post:", error)
  }
}
