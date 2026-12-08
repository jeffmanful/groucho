import { NextRequest } from "next/server"
import { handleDiscoverSchema } from "@/lib/submission-triage/handlers"
import { authorizeSubmissionsRequest, noStoreJson } from "@/lib/submission-triage/v1-auth"

export async function POST(req: NextRequest) {
  const auth = await authorizeSubmissionsRequest(req)
  if (!auth.ok) return auth.response
  const { organisationId, projectId, apiKeyId } = auth.context

  const body = await req.json().catch(() => null)
  try {
    const result = await handleDiscoverSchema({
      organisationId,
      projectId,
      body,
      actorEmail: `api-key:${apiKeyId}`,
      requestId: auth.requestId,
    })
    return noStoreJson(result.body, { status: result.status })
  } catch (error) {
    console.error("v1 triage discover:", error)
    return noStoreJson({ error: "Database error" }, { status: 500 })
  }
}
