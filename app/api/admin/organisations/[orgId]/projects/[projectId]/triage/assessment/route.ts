import { projectRoute, serverError } from "@/lib/admin-project-route"
import { supabase } from "@/lib/supabase"
import { artistProfiles } from "@/lib/submission-triage/artist-profiles"
import { validProfile } from "@/lib/submission-triage/artist-assessment"
import { noStoreJson } from "@/lib/submission-triage/v1-auth"

type Context = { params: Promise<{ orgId: string; projectId: string }> }

export async function GET(_: Request, { params }: Context) {
  const route = await projectRoute(params, "admin")
  if (!route.ok) return route.response
  const { orgId, projectId } = route.value
  try {
    return noStoreJson({ profiles: await artistProfiles(orgId, projectId) })
  } catch (error) {
    return serverError("Read artist profiles", error)
  }
}

export async function POST(req: Request, { params }: Context) {
  const route = await projectRoute(params, "admin")
  if (!route.ok) return route.response
  const { orgId, projectId, actor } = route.value
  const body = await req.json().catch(() => null)
  if (!validProfile(body?.profile) || !Number.isSafeInteger(body.baseRevision))
    return noStoreJson({ error: "Invalid assessment profile" }, { status: 400 })
  const conflict = () => noStoreJson({ error: "Profile changed. Reload to compare revisions." }, { status: 409 })
  try {
    const [current] = await artistProfiles(orgId, projectId, true)
    if ((current?.revision ?? 0) !== body.baseRevision) return conflict()
    const revision = body.baseRevision + 1
    const { error } = await supabase.from("submission_artist_profiles").insert({
      organisation_id: orgId, project_id: projectId, revision, profile: body.profile, published_by: actor.email,
    })
    if (error?.code === "23505") return conflict()
    if (error) throw error
    return noStoreJson({ ...body.profile, revision })
  } catch (error) {
    return serverError("Publish artist profile", error)
  }
}
