/**
 * Proof that this browser arrived through an emailed reset link.
 *
 * A signed-in session alone must not be enough to set a new password, so the
 * auth callback issues this short-lived cookie only after a recovery link is
 * exchanged, and the reset handler requires it for the same user.
 */
export const PASSWORD_RECOVERY_COOKIE = "groucho_password_recovery"
export const PASSWORD_RECOVERY_LIFETIME_MS = 20 * 60_000
export const PASSWORD_MIN_LENGTH = 8
/** bcrypt ignores anything past 72 bytes. */
export const PASSWORD_MAX_LENGTH = 72

function encode(value: string): string {
  return btoa(value).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "")
}

function decode(value: string): string {
  return atob(value.replace(/-/g, "+").replace(/_/g, "/"))
}

async function hmacKey(): Promise<CryptoKey | null> {
  const secret = process.env.AUTH_SECRET?.trim()
  if (!secret) return null
  return crypto.subtle.importKey(
    "raw", new TextEncoder().encode(`password-recovery:${secret}`),
    { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"],
  )
}

export async function issuePasswordRecoveryToken(userId: string, issuedAt = Date.now()): Promise<string | null> {
  const key = await hmacKey()
  if (!key || !userId) return null
  const body = encode(JSON.stringify({ userId, issuedAt }))
  const signature = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(body))
  return `${body}.${encode(String.fromCharCode(...new Uint8Array(signature)))}`
}

export async function verifyPasswordRecoveryToken(raw: string | undefined, userId: string): Promise<boolean> {
  if (!raw || !userId) return false
  const key = await hmacKey()
  if (!key) return false
  try {
    const [body, signature] = raw.split(".")
    if (!body || !signature) return false
    const valid = await crypto.subtle.verify(
      "HMAC", key,
      Uint8Array.from(decode(signature), (character) => character.charCodeAt(0)),
      new TextEncoder().encode(body),
    )
    if (!valid) return false
    const payload = JSON.parse(decode(body)) as { userId?: unknown; issuedAt?: unknown }
    if (payload.userId !== userId || typeof payload.issuedAt !== "number") return false
    const age = Date.now() - payload.issuedAt
    return age >= -60_000 && age <= PASSWORD_RECOVERY_LIFETIME_MS
  } catch {
    return false
  }
}

/** Where the reset pages send someone, keeping the demo sign-in when that is where they started. */
export function passwordFlowPath(
  page: "/login" | "/login/forgot" | "/login/reset",
  nextPath: string,
  demo: boolean,
  extra: Record<string, string> = {},
): string {
  const params = new URLSearchParams(extra)
  if (nextPath && nextPath !== "/admin") params.set("next", nextPath)
  if (demo) params.set("demo", "colors")
  const query = params.toString()
  return query ? `${page}?${query}` : page
}
