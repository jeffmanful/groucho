const TRACKING_PARAM_PREFIXES = ["utm_"]
const TRACKING_PARAM_EXACT = new Set([
  "igsh",
  "igshid",
  "si",
  "fbclid",
  "gclid",
  "ref",
  "ref_src",
  "feature",
  "ab_channel",
  "pp",
  "s",
  "t",
])

const SOCIAL_PROFILE_HOSTS = new Set([
  "instagram.com",
  "tiktok.com",
  "soundcloud.com",
  "open.spotify.com",
  "x.com",
  "twitter.com",
  "bandcamp.com",
  "facebook.com",
  "threads.net",
])

const GENERIC_ROOT_HOSTS = new Set([
  ...SOCIAL_PROFILE_HOSTS,
  "youtube.com",
  "youtu.be",
  "music.apple.com",
  "linktr.ee",
])

function ensureScheme(raw: string): string | null {
  const trimmed = raw.trim()
  if (!trimmed) return null
  if (/^https?:\/\//i.test(trimmed)) return trimmed
  if (/^[a-z0-9.-]+\.[a-z]{2,}(?:\/.*)?$/i.test(trimmed)) {
    return `https://${trimmed}`
  }
  return null
}

/**
 * Normalizes URLs for deterministic matching across tracking params, trailing slashes,
 * mobile subdomains, and YouTube shortlinks. Returns null for bare root social domains
 * (e.g. `https://instagram.com/`) so generic links never match unrelated submissions.
 */
export function canonicalizeUrl(raw: string): string | null {
  const withScheme = ensureScheme(raw)
  if (!withScheme) return null

  let parsed: URL
  try {
    parsed = new URL(withScheme)
  } catch {
    return null
  }

  let host = parsed.hostname.toLowerCase().replace(/^(?:www\.|m\.)/, "")
  if (host === "twitter.com") host = "x.com"

  if (host === "youtu.be") {
    const videoId = parsed.pathname.replace(/^\/+|\/+$/g, "").split("/")[0]
    if (!videoId) return null
    return `youtube.com/watch?v=${videoId}`
  }

  // Filter tracking parameters and sort remaining query params deterministically.
  const keptParams = new URLSearchParams()
  const entries = [...parsed.searchParams.entries()].sort(([a], [b]) => a.localeCompare(b))
  for (const [key, val] of entries) {
    const lowerKey = key.toLowerCase()
    if (
      TRACKING_PARAM_EXACT.has(lowerKey) ||
      TRACKING_PARAM_PREFIXES.some((prefix) => lowerKey.startsWith(prefix))
    ) {
      continue
    }
    if (val.trim()) keptParams.append(key, val.trim())
  }

  let path = parsed.pathname.replace(/\/+$/g, "")
  if (SOCIAL_PROFILE_HOSTS.has(host) || host === "linktr.ee") {
    path = path.toLowerCase()
  }

  if (!path && GENERIC_ROOT_HOSTS.has(host)) {
    return null
  }
  if (host === "open.spotify.com") {
    // Strip locale prefix such as /intl-en/artist/...
    path = path.replace(/^\/intl-[a-z-]+(?=\/)/i, "")
  }

  const query = keptParams.toString()
  return query ? `${host}${path}?${query}` : `${host}${path}`
}

export function normalizeName(raw: string): string {
  const cleaned = raw
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim()
  return cleaned.length >= 2 ? cleaned : ""
}

const TITLE_NOISE_RE =
  /\((?:official\s*(?:music\s*)?video|official\s*audio|lyric\s*video|audio|visualiser|visualizer|demo|unreleased|prod\.?[^)]*)\)|\[(?:official\s*(?:music\s*)?video|official\s*audio|audio|demo|unreleased)\]/gi

export function normalizeTitle(raw: string): string {
  const cleaned = raw
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(TITLE_NOISE_RE, " ")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim()
  return cleaned.length >= 2 ? cleaned : ""
}

export function normalizeEmailOrHandle(raw: string): string {
  const trimmed = raw.trim().toLowerCase()
  if (!trimmed) return ""
  const asUrl = canonicalizeUrl(trimmed)
  if (asUrl) return asUrl
  if (trimmed.startsWith("@")) return trimmed.slice(1).trim()
  return trimmed
}

export function normalizeStrongId(raw: string): string {
  return raw.trim().toLowerCase()
}

export function normalizeFreeText(raw: string): string {
  return raw.trim().toLowerCase().replace(/\s+/g, " ")
}
