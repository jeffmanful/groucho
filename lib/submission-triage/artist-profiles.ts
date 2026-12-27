import { supabase } from "@/lib/supabase"
import { validProfile, type PublishedProfile } from "./artist-assessment"

export async function artistProfiles(org: string, project: string, latestOnly = false): Promise<PublishedProfile[]> {
  const query = supabase.from("submission_artist_profiles").select("revision,profile")
    .eq("organisation_id", org).eq("project_id", project).order("revision", { ascending: false })
  const { data, error } = await (latestOnly ? query.limit(1) : query)
  if (error) throw error
  return (data ?? []).map(row => {
    if (!validProfile(row.profile)) throw Error("Invalid stored profile")
    return { ...row.profile, revision: row.revision }
  })
}
