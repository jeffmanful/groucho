import { NextRequest, NextResponse } from "next/server"
import { resolveAdminActor } from "@/lib/admin-actor"
import { buildAdminApplicationsPage } from "@/lib/admin-applications-page"
import { requireOrgMember, unauthorized } from "@/lib/org-access"
import { supabase } from "@/lib/supabase"

/** The review queue for one project: filtered page, per-queue counts and workload metrics. */
export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ orgId: string; projectId: string }> },
) {
  const actor = await resolveAdminActor()
  if (!actor) return unauthorized()
  const { orgId, projectId } = await params
  const deny = await requireOrgMember(actor, orgId)
  if (deny) return deny

  const { data: project, error: projectError } = await supabase
    .from("projects")
    .select("id, settings")
    .eq("id", projectId)
    .eq("organisation_id", orgId)
    .maybeSingle()
  if (projectError || !project) return NextResponse.json({ error: "Not found" }, { status: 404 })

  try {
    return NextResponse.json(await buildAdminApplicationsPage({
      organisationId: orgId, projectId, settings: project.settings, search: new URL(req.url).searchParams,
    }))
  } catch (error) {
    console.error("application queue:", error)
    return NextResponse.json({ error: "Database error" }, { status: 500 })
  }
}
