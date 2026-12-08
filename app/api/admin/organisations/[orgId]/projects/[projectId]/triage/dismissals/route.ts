import { projectRoute, serverError } from "@/lib/admin-project-route"
import { upsertTriageDismissal } from "@/lib/submission-triage/store"
import { parseDismissalInput } from "@/lib/submission-triage/fingerprints"
import { noStoreJson } from "@/lib/submission-triage/v1-auth"

export async function POST(
  req: Request,
  { params }: { params: Promise<{ orgId: string; projectId: string }> },
) {
  const route = await projectRoute(params, "member")
  if (!route.ok) return route.response
  const { orgId, projectId, actor } = route.value

  const body = await req.json().catch(() => null)
  const parsed = parseDismissalInput(body)
  if (!parsed.ok) {
    return noStoreJson({ error: parsed.error }, { status: 400 })
  }

  try {
    const { dismissal, created } = await upsertTriageDismissal({
      organisationId: orgId,
      projectId,
      fingerprint: parsed.value.fingerprint,
      category: parsed.value.category,
      submissionIds: parsed.value.submissionIds,
      evidenceSignature: parsed.value.evidenceSignature,
      reason: parsed.value.reason,
      actorId: parsed.value.actorId ?? actor.email,
    })
    return noStoreJson({ dismissal, created }, { status: created ? 201 : 200 })
  } catch (error) {
    return serverError("admin triage dismissal post:", error)
  }
}
