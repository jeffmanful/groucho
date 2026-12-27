import type { components } from "../../packages/sdk/src/generated/openapi"

type Schema = components["schemas"]
export type Evidence = Schema["ArtistEvidenceBatch"]["items"][number]
type Assessment = Schema["ArtistAssessment"]

export const objectives = {
  discovery: "COLORS discovery · Find unfamiliar listening links from returning artists",
  intake: "COLORS intake · Check that submissions are ready for listening",
}
export type ArtistProfile = {
  objective: keyof typeof objectives
  checkProfiles: boolean
  showContext: boolean
}
export type PublishedProfile = ArtistProfile & { revision: number }
export const colorsProfile: ArtistProfile = { objective: "discovery", checkProfiles: true, showContext: true }

export function validProfile(value: unknown): value is ArtistProfile {
  const p = value as ArtistProfile
  return !!p && Object.keys(p).length === 3 && typeof p.objective === "string"
    && Object.hasOwn(objectives, p.objective) && typeof p.checkProfiles === "boolean" && typeof p.showContext === "boolean"
}

// Only host observations permitted for comparison enter this evaluator.
// Ordering defines the first action. Retain other material checks as reasons.
export function assessArtist(e: Evidence, profile: PublishedProfile): Assessment | null {
  if (e.source !== "host" || !e.uses.includes("comparison") || !e.uses.includes("display")) return null
  const reasons: Assessment["reasons"] = []
  function cite(explanation: string, ...fields: (keyof Evidence)[]) {
    reasons.push({ explanation, evidenceIds: fields.map(field => e.id + "@" + e.version + "/" + field) })
  }
  function result(action: Assessment["action"], recommendation: string): Assessment {
    return { id: e.id, version: e.version, profileRevision: profile.revision,
      objective: objectives[profile.objective], action, recommendation, reasons }
  }

  const uncertain = e.link === "automatic" || e.link === "ambiguous"
  if (uncertain) cite(e.link === "automatic"
    ? "The directory match is automatic. Artist history is unconfirmed."
    : "Several directory entries could match. Artist history is unconfirmed.", "link")
  const issues = profile.checkProfiles
    ? (["instagram","youtube","tiktok"] as const).filter(k => ["conflict","invalid"].includes(e[k]))
    : []
  const labels = { instagram: "Instagram", youtube: "YouTube", tiktok: "TikTok" }
  for (const key of issues) cite(e[key] === "conflict"
    ? labels[key] + " handles disagree. This may be a different account."
    : labels[key] + " has an unrecognised handle format.", key)
  if (e.workCount === 0) cite("No usable listening link was indexed.", "workCount")
  if (uncertain) return result("verify_artist", "Confirm the artist link before using their history.")
  if (issues.length) return result("check_profiles", "Check the flagged profiles against the original submission.")
  if (!e.workCount) return result("find_audio", "Check the submission for listening material.")

  const history = profile.objective === "discovery" && e.link === "manual"
  const previous = e.previousCount
  const repeated = e.repeatedCount
  const comparable = history && previous !== null && previous > 0 && repeated !== null && repeated >= 0 && repeated <= e.workCount
  if (comparable) {
    const fresh = e.workCount - repeated
    cite(fresh
      ? fresh + " of " + e.workCount + " listening links did not appear in this artist’s earlier active submissions."
      : "Every indexed listening link appeared in an earlier active submission from this artist.",
      "link", "previousCount", "workCount", "repeatedCount")
  } else {
    cite(e.workCount === 1 ? "One listening link is available." : e.workCount + " listening links are available.", "workCount")
    if (profile.objective === "discovery" && (e.link !== "manual" || previous === null || (previous > 0 && repeated === null)))
      cite("There is no confirmed comparison with earlier material.", "link", "previousCount", "repeatedCount")
  }
  if (profile.showContext && e.link === "manual" && e.publishedShows !== null && e.publishedShows > 0)
    cite("The linked artist has published COLORS credits. Listen for the merits of this submission.", "link", "publishedShows")
  if (comparable)
    return repeated < e.workCount
      ? result("listen_new", "Listen to the new links first. Check whether the recordings are new.")
      : result("compare_links", "Compare the recordings with the earlier submissions before treating this as a repeat.")
  return result("listen", "Listen to the submission and judge its fit for COLORS.")
}
