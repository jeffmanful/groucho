import { assessArtist, colorsProfile, type Evidence, type PublishedProfile } from "./artist-assessment"
import { artistExamples } from "./artist-examples"

export const buckets = ["all", "returning", "profiles", "missing"] as const
export type Bucket = typeof buckets[number]
type Summary = {
  state: "ready"
  active: number
  counts: Record<Bucket, number>
  publishedAt: string | null
  items: Evidence[]
}
export type Overview = { state: "pending" | "running" | "failed" | "unavailable" } |
  (Omit<Summary,"items"> & {
    revision: number | null
    rows: { evidence: Evidence; assessment: ReturnType<typeof assessArtist> }[]
  })

export function overview(data: Summary, profile?: PublishedProfile): Overview {
  return {
    state: "ready", active: data.active, counts: data.counts, publishedAt: data.publishedAt,
    revision: profile?.revision ?? null,
    rows: data.items.map(evidence => ({ evidence, assessment: profile ? assessArtist(evidence, profile) : null })),
  }
}

export function sampleOverview(bucket: Bucket): Overview {
  const items = artistExamples.map(([, evidence], index) => ({ ...evidence, id: String(90002 + index) }))
  const groups = {
    all: items,
    returning: items.filter(e => e.previousCount),
    profiles: items.filter(e => [e.instagram,e.tiktok,e.youtube].some(v => v === "conflict" || v === "invalid")),
    missing: items.filter(e => !e.workCount),
  }
  return overview({
    state: "ready", active: items.length, publishedAt: null,
    counts: { all: items.length, returning: groups.returning.length, profiles: groups.profiles.length, missing: groups.missing.length },
    items: groups[bucket],
  }, { ...colorsProfile, revision: 1 })
}
