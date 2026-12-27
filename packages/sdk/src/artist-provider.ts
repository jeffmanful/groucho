/** External results are separate from evidence used for triage or ranking. */
export type ChannelEvidence = {
  source: "youtube"
  use: "display"
  observedAt: string
  expiresAt: string
} & (
  | { state: "available"; channelId: string; title: string; subscribers: number | null; videos: number | null }
  | { state: "unknown"; reason: "disabled" | "invalid" | "quota" | "unavailable" | "not_found" }
)

export interface ArtistProvider {
  check(input: { artistKey: string; channel: string }): Promise<ChannelEvidence>
  revoke(): void
}

export function createYouTubeProvider(options: {
  project: string
  apiKey: string
  enabled: boolean
  reserve: () => Promise<boolean>
  fetch?: typeof fetch
}): ArtistProvider {
  const cache = new Map<string, { until: number; result: Promise<ChannelEvidence> }>()
  let active = options.enabled && Boolean(options.project && options.apiKey)
  const now = () => new Date().toISOString()
  const unknown = (reason: Extract<ChannelEvidence, { state: "unknown" }>["reason"]): ChannelEvidence =>
    ({ source: "youtube", use: "display", observedAt: now(), expiresAt: now(), state: "unknown", reason })

  const count = (value: unknown) => typeof value === "string" && /^\d+$/.test(value)
    && Number.isSafeInteger(Number(value)) ? Number(value) : null

  async function read(channel: string, until: number): Promise<ChannelEvidence> {
    const url = new URL("https://www.googleapis.com/youtube/v3/channels")
    url.searchParams.set("part", "snippet,statistics")
    url.searchParams.set("fields", "items(id,snippet/title,statistics(subscriberCount,hiddenSubscriberCount,videoCount))")
    url.searchParams.set(channel.startsWith("@") ? "forHandle" : "id", channel)
    try {
      for (let attempt = 0; attempt < 2; attempt++) {
        if (!active || !await options.reserve()) return unknown(active ? "quota" : "disabled")
        if (!active) return unknown("disabled")
        const result = await (options.fetch ?? fetch)(url, {
          headers: { "X-Goog-Api-Key": options.apiKey }, cache: "no-store",
          redirect: "error", signal: AbortSignal.timeout(3000),
        })
        if (result.status >= 500 && !attempt) continue
        if (!result.ok) return unknown(result.status === 429 ? "quota" : "unavailable")
        const data = await result.json()
        const item = data?.items?.[0]
        if (!active) return unknown("disabled")
        if (!item) return unknown("not_found")
        if (typeof item.id !== "string" || !/^UC[\w-]{22}$/.test(item.id) ||
            (!channel.startsWith("@") && item.id !== channel) ||
            typeof item.snippet?.title !== "string") return unknown("unavailable")
        return {
          source: "youtube", use: "display", state: "available", observedAt: now(),
          expiresAt: new Date(until).toISOString(), channelId: item.id, title: item.snippet.title,
          subscribers: item.statistics?.hiddenSubscriberCount === false ? count(item.statistics.subscriberCount) : null,
          videos: count(item.statistics?.videoCount),
        }
      }
    } catch { return unknown("unavailable") }
    return unknown("unavailable")
  }

  return {
    revoke() { active = false; cache.clear() },
    async check({ artistKey, channel }) {
      if (!active) return unknown("disabled")
      if (!artistKey || !/^(?:@[\p{L}\p{N}_.-]{3,30}|UC[\w-]{22})$/u.test(channel)) return unknown("invalid")
      const key = JSON.stringify([options.project, artistKey, channel])
      for (const [k, entry] of cache) if (entry.until <= Date.now()) cache.delete(k)
      const existing = cache.get(key)
      if (existing) return existing.result
      const until = Date.now() + 3600000
      const result = read(channel, until)
      if (cache.size >= 500) cache.delete(cache.keys().next().value!)
      cache.set(key, { until, result })
      const evidence = await result
      if (evidence.state === "unknown") cache.delete(key)
      return evidence
    },
  }
}
