/* The proxy has already checked who is signed in before a dashboard request reaches its page or route.
   It hands that answer on in a request header, signed so nothing outside the server can write one.
   Only Web Crypto is used here, so the proxy can import this file. */
export const ACTOR_HEADER = "x-groucho-actor"

export type SignedActor =
  | { kind: "platform"; email: string }
  | { kind: "member"; userId: string; email: string | null }

/** Long enough for one request to be handled, short enough that a value is useless afterwards. */
const LIFETIME_MS = 60_000
/** Keeps these signatures apart from the other tokens signed with the same secret. */
const PURPOSE = "groucho-actor-v1:"

const encoder = new TextEncoder()

function toBase64Url(bytes: Uint8Array): string {
  let binary = ""
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "")
}

function fromBase64Url(value: string): Uint8Array<ArrayBuffer> {
  const binary = atob(value.replace(/-/g, "+").replace(/_/g, "/"))
  const bytes = new Uint8Array(binary.length)
  for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index)
  return bytes
}

function signingKey(secret: string, usage: "sign" | "verify") {
  return crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, [usage])
}

export async function signActor(actor: SignedActor, secret: string, now = Date.now()): Promise<string> {
  const payload = toBase64Url(encoder.encode(JSON.stringify({ actor, expires: now + LIFETIME_MS })))
  const signature = await crypto.subtle.sign("HMAC", await signingKey(secret, "sign"), encoder.encode(PURPOSE + payload))
  return `${payload}.${toBase64Url(new Uint8Array(signature))}`
}

/** The actor the proxy vouched for, or null when the value is missing, altered, expired or malformed. */
export async function readSignedActor(value: string | null | undefined, secret: string | undefined, now = Date.now()): Promise<SignedActor | null> {
  if (!value || !secret) return null
  try {
    const [payload, signature, extra] = value.split(".")
    if (!payload || !signature || extra !== undefined) return null
    const valid = await crypto.subtle.verify("HMAC", await signingKey(secret, "verify"), fromBase64Url(signature), encoder.encode(PURPOSE + payload))
    if (!valid) return null
    const body = JSON.parse(new TextDecoder().decode(fromBase64Url(payload))) as { actor?: Record<string, unknown>; expires?: unknown }
    if (typeof body.expires !== "number" || body.expires < now) return null
    const actor = body.actor
    if (actor?.kind === "platform" && typeof actor.email === "string" && actor.email) return { kind: "platform", email: actor.email }
    if (actor?.kind === "member" && typeof actor.userId === "string" && actor.userId) {
      return { kind: "member", userId: actor.userId, email: typeof actor.email === "string" ? actor.email : null }
    }
    return null
  } catch {
    return null
  }
}
