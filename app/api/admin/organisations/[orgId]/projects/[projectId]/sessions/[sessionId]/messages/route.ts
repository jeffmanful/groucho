import { NextResponse } from "next/server"
import { resolveAdminActor } from "@/lib/admin-actor"
import { requireOrgMember, unauthorized } from "@/lib/org-access"
import { buildAdminSessionTranscript } from "@/lib/admin-application-detail"

export async function GET(
  _req: Request,
  {
    params,
  }: {
    params: Promise<{ orgId: string; projectId: string; sessionId: string }>
  },
) {
  const actor = await resolveAdminActor()
  if (!actor) return unauthorized()
  const { orgId, projectId, sessionId } = await params
  const deny = await requireOrgMember(actor, orgId)
  if (deny) return deny
  try {
    const data = await buildAdminSessionTranscript({ orgId, projectId, sessionId })
    if (!data) return NextResponse.json({ error: "Not found" }, { status: 404 })
    return NextResponse.json(data)
  } catch (error) {
    console.error("messages transcript:", error)
    return NextResponse.json({ error: "Database error" }, { status: 500 })
  }
}
