const TRACKING_PARAM_PREFIXES = ["utm_"]
const TRACKING_PARAM_EXACT = new Set([
  "igsh",
  "igshid",
  "si",
  "is",
  "sci",
  "fbclid",
  "gclid",
  "ref",
  "ref_src",
  "feature",
  "ab_channel",
  "pp",
  "s",
  "t",
  "_r",
  "_t",
  "ls",
  "l",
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
  "youtube.com",
])

const STRIP_ALL_QUERY_HOSTS = new Set([
  "instagram.com",
  "tiktok.com",
  "x.com",
  "soundcloud.com",
  "open.spotify.com",
  "bandcamp.com",
  "facebook.com",
  "threads.net",
  "linktr.ee",
])

const GENERIC_ROOT_HOSTS = new Set([
  ...SOCIAL_PROFILE_HOSTS,
  "youtu.be",
  "music.apple.com",
  "linktr.ee",
])

function ensureScheme(raw: string): string | null {
  const cleaned = raw
    .trim()
    .replace(/[…]+$/g, "")
    .replace(/\?$/g, "")
  if (!cleaned) return null
  if (/^https?:\/\//i.test(cleaned)) return cleaned
  if (/^[a-z0-9.-]+\.[a-z]{2,}(?:\/.*)?$/i.test(cleaned)) {
    return `https://${cleaned}`
  }
  return null
}

/**
 * Normalizes URLs for deterministic matching across tracking params, trailing slashes,
 * mobile subdomains, storefront prefixes, and YouTube shortlinks. Returns null for bare
 * root social domains (e.g. `https://instagram.com/`) so generic links never match.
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

  let path = parsed.pathname.replace(/\/+$/g, "")

  if (host === "open.spotify.com") {
    // Strip locale prefix such as /intl-en/artist/... while preserving base62 ID case.
    path = path.replace(/^\/intl-[a-z-]+(?=\/)/i, "")
  } else if (host === "music.apple.com") {
    // Strip 2-letter storefront prefix (e.g. /fr/album/... -> /album/...).
    path = path.replace(/^\/[a-z]{2}(?=\/)/i, "").toLowerCase()
  } else if (host === "youtube.com") {
    if (path.toLowerCase().startsWith("/@")) {
      path = path.toLowerCase()
    }
  } else if (SOCIAL_PROFILE_HOSTS.has(host) || host === "linktr.ee" || host.endsWith(".lnk.to") || host.endsWith("ffm.to")) {
    path = path.toLowerCase()
  }

  if (!path && GENERIC_ROOT_HOSTS.has(host)) {
    return null
  }

  const keptParams = new URLSearchParams()
  if (!STRIP_ALL_QUERY_HOSTS.has(host)) {
    const entries = [...parsed.searchParams.entries()].sort(([a], [b]) => a.localeCompare(b))
    for (const [key, val] of entries) {
      const lowerKey = key.toLowerCase()
      if (host === "youtube.com") {
        if (lowerKey === "v" && val.trim()) {
          keptParams.append("v", val.trim())
        }
        continue
      }
      if (host === "music.apple.com") {
        if (lowerKey === "i" && val.trim()) {
          keptParams.append("i", val.trim())
        }
        continue
      }
      if (
        TRACKING_PARAM_EXACT.has(lowerKey) ||
        TRACKING_PARAM_PREFIXES.some((prefix) => lowerKey.startsWith(prefix))
      ) {
        continue
      }
      if (val.trim()) keptParams.append(key, val.trim())
    }
  }

  const query = keptParams.toString()
  return query ? `${host}${path}?${query}` : `${host}${path}`
}

const PLATFORM_NOISE_VALUES = new Set([
  "instagram",
  "tiktok",
  "youtube",
  "spotify",
  "soundcloud",
  "twitter",
  "facebook",
  "bandcamp",
  "apple music",
  "n/a",
  "none",
])

/**
 * Normalizes social profile fields that may contain full URLs, bare domain URLs,
 * `@handles`, `@ handle` typos, or bare handles, inferring platform host from `fieldPath`.
 */
export function canonicalizeProfileValue(raw: string, fieldPath?: string): string | null {
  const trimmed = raw.trim()
  if (!trimmed) return null

  const asUrl = canonicalizeUrl(trimmed)
  if (asUrl) return asUrl

  // Skip bio/sentence text accidentally pasted into a handle field.
  if (trimmed.length > 60 && trimmed.split(/\s+/).length >= 5) {
    return null
  }

  const p = (fieldPath ?? "").toLowerCase()
  const looksLikeHandleField =
    trimmed.startsWith("@") ||
    /(?:handle|username|user_name|account|instagram|tiktok|youtube|twitter|soundcloud)/.test(p)
  if (!looksLikeHandleField) {
    return null
  }

  if (PLATFORM_NOISE_VALUES.has(trimmed.toLowerCase())) {
    return null
  }

  const handle = trimmed
    .replace(/^@+\s*/, "")
    .replace(/\s+/g, "")
    .toLowerCase()
    .replace(/^\/+|\/+$/g, "")

  if (handle.length < 2 || PLATFORM_NOISE_VALUES.has(handle)) return null

  if (p.includes("instagram")) return `instagram.com/${handle}`
  if (p.includes("tiktok")) return `tiktok.com/@${handle}`
  if (p.includes("youtube")) return `youtube.com/@${handle}`
  if (p.includes("twitter") || /(?:^|[._])x(?:_|$)/.test(p)) return `x.com/${handle}`
  if (p.includes("soundcloud")) return `soundcloud.com/${handle}`

  return handle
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

/**
 * Collapses spaces for names >= 4 chars (so "Didi B", "DIDI-B", "DidiB" all match "didib")
 * while keeping short 2-3 char names exact.
 */
export function normalizeNameKey(raw: string): string {
  const base = normalizeName(raw)
  if (!base) return ""
  const compact = base.replace(/\s+/g, "")
  return compact.length >= 4 ? compact : base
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
