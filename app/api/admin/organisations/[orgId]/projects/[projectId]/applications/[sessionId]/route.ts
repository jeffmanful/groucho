import { NextResponse } from "next/server"
import { resolveAdminActor } from "@/lib/admin-actor"
import { fetchOrgRole, forbidden, unauthorized } from "@/lib/org-access"
import { buildAdminApplication } from "@/lib/admin-application-detail"

export async function GET(
  _req: Request,
  { params }: { params: Promise<{ orgId: string; projectId: string; sessionId: string }> },
) {
  const actor = await resolveAdminActor()
  if (!actor) return unauthorized()
  const { orgId, projectId, sessionId } = await params
  const role = actor.kind === "platform" ? "platform" : await fetchOrgRole(actor.userId, orgId)
  if (!role) return forbidden()
  try {
    const data = await buildAdminApplication({ orgId, projectId, sessionId }, role)
    if (!data) return NextResponse.json({ error: "Not found" }, { status: 404 })
    return NextResponse.json(data)
  } catch (error) {
    console.error("application:", error)
    return NextResponse.json({ error: "Database error" }, { status: 500 })
  }
}
