import { describe, expect, it } from "vitest"
import { readSignedActor, signActor } from "@/lib/admin-actor-header"

const secret = "test-secret"
const member = { kind: "member" as const, userId: "user-1", email: "person@example.com" }

describe("the actor the proxy vouches for", () => {
  it("is read back as it was signed", async () => {
    expect(await readSignedActor(await signActor(member, secret), secret)).toEqual(member)
    const platform = { kind: "platform" as const, email: "admin@example.com" }
    expect(await readSignedActor(await signActor(platform, secret), secret)).toEqual(platform)
  })

  it("is refused when missing, signed with another secret, or when no secret is set", async () => {
    const value = await signActor(member, secret)
    expect(await readSignedActor(null, secret)).toBeNull()
    expect(await readSignedActor("", secret)).toBeNull()
    expect(await readSignedActor(value, "another-secret")).toBeNull()
    expect(await readSignedActor(value, undefined)).toBeNull()
  })

  it("is refused when the contents are changed", async () => {
    const [, signature] = (await signActor(member, secret)).split(".")
    const forged = btoa(JSON.stringify({ actor: { kind: "platform", email: "attacker@example.com" }, expires: Date.now() + 60_000 }))
      .replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "")
    expect(await readSignedActor(`${forged}.${signature}`, secret)).toBeNull()
    expect(await readSignedActor(`${forged}.`, secret)).toBeNull()
    expect(await readSignedActor("not-a-token", secret)).toBeNull()
  })

  it("is refused once it has expired", async () => {
    const value = await signActor(member, secret, 1_000_000)
    expect(await readSignedActor(value, secret, 1_000_000 + 59_000)).toEqual(member)
    expect(await readSignedActor(value, secret, 1_000_000 + 61_000)).toBeNull()
  })

  it("does not accept another token signed with the same secret", async () => {
    // The same shape as a sign-in cookie: a payload and a plain HMAC of it.
    const payload = btoa(JSON.stringify({ actor: { kind: "platform", email: "attacker@example.com" }, expires: Date.now() + 60_000 }))
      .replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "")
    const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"])
    const signature = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(payload)))
    const encoded = btoa(String.fromCharCode(...signature)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "")
    expect(await readSignedActor(`${payload}.${encoded}`, secret)).toBeNull()
  })
})
