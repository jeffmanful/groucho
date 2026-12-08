import { projectRoute, serverError } from "@/lib/admin-project-route"
import { handleDiscoverSchema } from "@/lib/submission-triage/handlers"
import { noStoreJson } from "@/lib/submission-triage/v1-auth"

export async function POST(
  req: Request,
  { params }: { params: Promise<{ orgId: string; projectId: string }> },
) {
  const route = await projectRoute(params, "admin")
  if (!route.ok) return route.response
  const { orgId, projectId, actor } = route.value

  const body = await req.json().catch(() => null)
  try {
    const result = await handleDiscoverSchema({
      organisationId: orgId,
      projectId,
      body,
      actorEmail: actor.email,
      requestId: req.headers.get("x-request-id") ?? undefined,
    })
    return noStoreJson(result.body, { status: result.status })
  } catch (error) {
    return serverError("admin triage discover:", error)
  }
}
