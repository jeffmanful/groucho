import { NextRequest } from "next/server"
import { handleUpdateTriageConfig } from "@/lib/submission-triage/handlers"
import { getTriageConfig } from "@/lib/submission-triage/store"
import { authorizeSubmissionsRequest, noStoreJson } from "@/lib/submission-triage/v1-auth"

export async function GET(req: NextRequest) {
  const auth = await authorizeSubmissionsRequest(req)
  if (!auth.ok) return auth.response
  const { organisationId, projectId } = auth.context

  try {
    const config = await getTriageConfig(organisationId, projectId)
    return noStoreJson({ config })
  } catch (error) {
    console.error("v1 triage config get:", error)
    return noStoreJson({ error: "Database error" }, { status: 500 })
  }
}

export async function PUT(req: NextRequest) {
  const auth = await authorizeSubmissionsRequest(req)
  if (!auth.ok) return auth.response
  const { organisationId, projectId, apiKeyId } = auth.context

  const body = await req.json().catch(() => null)
  try {
    const result = await handleUpdateTriageConfig({
      organisationId,
      projectId,
      body,
      actorEmail: `api-key:${apiKeyId}`,
    })
    return noStoreJson(result.body, { status: result.status })
  } catch (error) {
    console.error("v1 triage config put:", error)
    return noStoreJson({ error: "Database error" }, { status: 500 })
  }
}
