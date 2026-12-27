import { createHash } from "node:crypto"
import { parseApplicantIdentity } from "./applicant-identity"

export type Audience = "community" | "artist"
export type Candidate = {
  email: unknown
  audience: Audience
  eligible: boolean
}
export type Recipient = { email: string; audience: Audience }

export function planWave(input: Candidate[], excluded: string[] = []) {
  const blocked = new Set(excluded.map(e => e.trim().toLowerCase()))
  const byEmail = new Map<string, Candidate[]>()
  const counts = { source: input.length, invalid: 0, excluded: 0, duplicate: 0, eligible: 0 }
  for (const candidate of input) {
    const parsed = parseApplicantIdentity({ email: candidate.email })
    if (!parsed.ok || !parsed.value || !["artist","community"].includes(candidate.audience)) {
      counts.invalid++
      continue
    }
    const email = parsed.value.email
    const matches = byEmail.get(email) ?? []
    matches.push(candidate)
    byEmail.set(email, matches)
  }
  const recipients: Recipient[] = []
  for (const [email, matches] of byEmail) {
    const audience = matches[0].audience
    // A contradictory or suppressed copy excludes the entire address.
    if (blocked.has(email) || matches.some(c => c.eligible !== true || c.audience !== audience)) {
      counts.excluded += matches.length
      continue
    }
    counts.duplicate += matches.length - 1
    recipients.push({ email, audience })
  }
  counts.eligible = recipients.length
  return { counts, recipients }
}

export function snapshotId(source: string, wave: string, recipients: Recipient[]) {
  const keys = recipients.map(({email,audience}) => JSON.stringify([email,audience])).sort()
  return createHash("sha256").update(JSON.stringify([source,wave,keys])).digest("hex")
}

type Profile = { attributes?: { email?: unknown; subscriptions?: { email?: { marketing?: {
  consent?: string; can_receive_email_marketing?: boolean; suppression?: unknown; list_suppressions?: unknown
} } } } }

export async function readAudience(kind: "lists" | "segments", id: string, audience: Audience,
  apiKey: string, request: typeof fetch = fetch) {
  if (!["lists","segments"].includes(kind) || !/^[a-zA-Z0-9_-]+$/.test(id) || !apiKey ||
    !["community","artist"].includes(audience)) throw Error("Invalid audience configuration")
  const endpoint = new URL("https://a.klaviyo.com/api/" + kind + "/" + id + "/profiles")
  endpoint.searchParams.set("additional-fields[profile]", "subscriptions")
  endpoint.searchParams.set("fields[profile]", "email,subscriptions")
  const candidates: Candidate[] = []
  const visited = new Set<string>()
  let next: string | null = endpoint.href
  while (next) {
    const url: URL = new URL(next, endpoint)
    if (url.origin !== endpoint.origin || url.pathname.replace(/\/$/, "") !== endpoint.pathname ||
      url.username || url.password || visited.has(url.href) || visited.size >= 1000) throw Error("Unsafe or incomplete pagination")
    visited.add(url.href)
    const response = await request(url, {
      method: "GET", redirect: "error", cache: "no-store", signal: AbortSignal.timeout(15000),
      headers: { Authorization: "Klaviyo-API-Key " + apiKey, revision:"2026-10-15", accept:"application/vnd.api+json" },
    })
    if (!response.ok) throw Error("Klaviyo read failed")
    const page = await response.json() as { data: Profile[]; links: { next: string | null } }
    if (!Array.isArray(page.data) || !page.links || (page.links.next !== null && !page.links.next))
      throw Error("Incomplete audience response")
    for (const profile of page.data) {
      const m = profile.attributes?.subscriptions?.email?.marketing
      const clear = (v: unknown) => v == null || (Array.isArray(v) && v.length === 0)
      candidates.push({email:profile.attributes?.email, audience, eligible: m?.consent === "SUBSCRIBED" &&
        m.can_receive_email_marketing === true && clear(m.suppression) && clear(m.list_suppressions)})
    }
    next = page.links.next
  }
  return candidates
}
