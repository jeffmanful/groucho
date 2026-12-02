import { NextRequest, NextResponse } from "next/server"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { POST } from "@/app/api/demo/colors/contact/route"

const mocks = vi.hoisted(() => ({ authorize: vi.fn(), from: vi.fn() }))
vi.mock("@/lib/shared-colors-demo", () => ({ authorizeColorsDemo: mocks.authorize }))
vi.mock("@/lib/supabase", () => ({ supabase: { from: mocks.from } }))

function query(data: unknown, error: unknown = null) {
  const chain = {
    select: vi.fn(() => chain),
    eq: vi.fn(() => chain),
    order: vi.fn(() => chain),
    limit: vi.fn(() => chain),
    update: vi.fn(() => chain),
    maybeSingle: vi.fn(async () => ({ data, error })),
  }
  return chain
}

function request(socialLinks: unknown, origin = "https://groucho.example.test") {
  return new NextRequest("https://groucho.example.test/api/demo/colors/contact", {
    method: "POST",
    headers: { origin },
    body: JSON.stringify({ sessionId: "browser-id", socialLinks }),
  })
}

describe("COLORS demo contact", () => {
  beforeEach(() => {
    mocks.authorize.mockResolvedValue({ sessionId: "bound-id", project: { context: { projectId: "bound-project" } } })
  })

  it("rejects cross-origin and unauthorized changes before touching a session", async () => {
    expect((await POST(request(["https://example.test/profile"], "https://not-groucho.example.test"))).status).toBe(403)
    expect(mocks.authorize).not.toHaveBeenCalled()
    mocks.authorize.mockResolvedValue(NextResponse.json({}, { status: 401 }))
    expect((await POST(request(["https://example.test/profile"]))).status).toBe(401)
    expect(mocks.from).not.toHaveBeenCalled()
  })

  it.each([[[]], [["@person"]], [["https://user:pass@example.test"]], [["javascript:alert(1)"]]])("requires a real profile URL when saving: %j", async links => {
    expect((await POST(request(links))).status).toBe(400)
    expect(mocks.from).not.toHaveBeenCalled()
  })

  it("does not save before completion or write to non-demo sessions", async () => {
    const active = query({ id: "row", status: "active" })
    mocks.from.mockReturnValueOnce(active)
    expect((await POST(request(["https://example.test/profile"]))).status).toBe(409)
    expect(active.update).not.toHaveBeenCalled()

    const complete = query({ id: "row", status: "completed" })
    mocks.from.mockReturnValueOnce(complete).mockReturnValueOnce(query({ metadata: {} }))
    expect((await POST(request(["https://example.test/profile"]))).status).toBe(404)
    expect(complete.update).not.toHaveBeenCalled()
    expect(mocks.from).toHaveBeenCalledTimes(3)
  })

  it.each([null, { city: "London", age: 25 }])("saves only links to the bound completed demo, preserving prior details", async details => {
    const session = query({ id: "row", status: "completed", applicant_details: details })
    const opening = query({ metadata: { colors_demo_session: true } })
    const save = query({ id: "row" })
    mocks.from.mockReturnValueOnce(session).mockReturnValueOnce(opening).mockReturnValueOnce(save)
    const response = await POST(request([" https://example.test/profile ", "https://example.test/profile"]))
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ saved: true })
    expect(mocks.authorize).toHaveBeenCalledWith(expect.any(NextRequest), "session", "browser-id")
    expect(session.eq.mock.calls).toEqual([["session_id", "bound-id"], ["project_id", "bound-project"]])
    expect(save.eq.mock.calls).toEqual([["id", "row"], ["project_id", "bound-project"], ["status", "completed"]])
    expect(save.update).toHaveBeenCalledWith({ applicant_details: { ...details, demoSocialLinks: ["https://example.test/profile"] } })
  })
})
