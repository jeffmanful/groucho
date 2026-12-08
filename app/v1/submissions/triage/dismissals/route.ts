import { NextRequest } from "next/server"
import { listTriageDismissals, upsertTriageDismissal } from "@/lib/submission-triage/store"
import { parseDismissalInput } from "@/lib/submission-triage/fingerprints"
import { authorizeSubmissionsRequest, noStoreJson } from "@/lib/submission-triage/v1-auth"

export async function GET(req: NextRequest) {
  const auth = await authorizeSubmissionsRequest(req)
  if (!auth.ok) return auth.response
  const { organisationId, projectId } = auth.context

  try {
    const dismissals = await listTriageDismissals(organisationId, projectId)
    return noStoreJson({ dismissals })
  } catch (error) {
    console.error("v1 triage dismissals list:", error)
    return noStoreJson({ error: "Database error" }, { status: 500 })
  }
}

export async function POST(req: NextRequest) {
  const auth = await authorizeSubmissionsRequest(req)
  if (!auth.ok) return auth.response
  const { organisationId, projectId, apiKeyId } = auth.context

  const body = await req.json().catch(() => null)
  const parsed = parseDismissalInput(body)
  if (!parsed.ok) {
    return noStoreJson({ error: parsed.error }, { status: 400 })
  }

  try {
    const { dismissal, created } = await upsertTriageDismissal({
      organisationId,
      projectId,
      fingerprint: parsed.value.fingerprint,
      category: parsed.value.category,
      submissionIds: parsed.value.submissionIds,
      evidenceSignature: parsed.value.evidenceSignature,
      reason: parsed.value.reason,
      actorId: parsed.value.actorId ?? `api-key:${apiKeyId}`,
    })
    return noStoreJson({ dismissal, created }, { status: created ? 201 : 200 })
  } catch (error) {
    console.error("v1 triage dismissals post:", error)
    return noStoreJson({ error: "Database error" }, { status: 500 })
  }
}
