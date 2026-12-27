import { projectRoute, serverError } from "@/lib/admin-project-route"
import { supabase } from "@/lib/supabase"
import { artistProfiles } from "@/lib/submission-triage/artist-profiles"
import { buckets, overview } from "@/lib/submission-triage/artist-overview"
import { noStoreJson } from "@/lib/submission-triage/v1-auth"

export async function GET(req: Request, { params }: { params: Promise<{ orgId: string; projectId: string }> }) {
  const route = await projectRoute(params, "admin")
  if (!route.ok) return route.response
  const { orgId, projectId } = route.value
  const query = new URL(req.url).searchParams
  const bucket = query.get("bucket") ?? "all"
  const page = Number(query.get("page") ?? 1)
  const groups = ["collision","group","possible_spam"].includes(bucket)
  if ((!groups && !buckets.some(b => b === bucket)) || !Number.isInteger(page) || page < 1 || page > 1000000)
    return noStoreJson({ error: "Invalid filter or page" }, { status: 400 })
  try {
    const { data, error } = await supabase.rpc(groups ? "submission_group_overview" : "submission_artist_overview", {
      p_org: orgId, p_project: projectId, bucket, page_number: page,
    })
    if (error) throw error
    if (groups) return data ? noStoreJson(data) : noStoreJson({error:"Index unavailable"}, {status:409})
    if (data.state !== "ready") return noStoreJson({ state: data.state })
    const [profile] = await artistProfiles(orgId, projectId, true)
    return noStoreJson(overview(data, profile))
  } catch (error) {
    return serverError("Artist intelligence", error)
  }
}
