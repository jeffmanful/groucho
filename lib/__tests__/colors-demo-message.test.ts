import { NextRequest, NextResponse } from "next/server"
import { expect, it, vi } from "vitest"
import { POST } from "@/app/api/demo/colors/message/route"

const mocks = vi.hoisted(() => ({ authorize: vi.fn(), from: vi.fn(), thin: vi.fn(), authored: vi.fn() }))
vi.mock("@/lib/shared-colors-demo", () => ({ authorizeColorsDemo: mocks.authorize }))
vi.mock("@/lib/supabase", () => ({ supabase: { from: mocks.from } }))
vi.mock("@/lib/colors-thin-conversation", () => ({
  COLORS_THIN_PILOT_MARKER: "colors_thin_pilot_v1",
  postColorsThinConversation: mocks.thin,
}))
vi.mock("@/lib/demo-conversation-profiles", () => ({ postDemoConversation: mocks.authored }))

function query(data: unknown) {
  const chain = {
    select: () => chain, eq: () => chain, order: () => chain, limit: () => chain,
    maybeSingle: async () => ({ data, error: null }),
  }
  return chain
}

it.each([
  { shared: false, authored: true },
  { shared: true, authored: true },
  { shared: true, authored: false },
])("routes email-only turns using the saved opening configuration (%j)", async ({ shared, authored }) => {
  const context = { projectId: "project-id" }
  mocks.authorize.mockResolvedValue({ project: { context }, sessionId: "bound-id", link: shared ? { variant: "artist" } : null })
  mocks.from.mockReturnValueOnce(query({ id: "row" })).mockReturnValueOnce(query({ metadata: {
    conversation_engine: "colors_thin_pilot_v1",
    ...(authored ? { conversation_profile: "project:revision" } : {}),
  } }))
  const respond = authored ? mocks.authored : mocks.thin
  respond.mockResolvedValue(NextResponse.json({ status: "active" }))
  const result = await POST(new NextRequest("https://example.test/api/demo/colors/message", {
    method: "POST",
    body: JSON.stringify({ sessionId: "browser-id", message: "I make music.", applicant: { email: "guest@example.test" } }),
  }))
  expect(result.status).toBe(200)
  expect(respond).toHaveBeenCalledWith(expect.objectContaining({
    context, sessionId: "bound-id", applicant: { email: "guest@example.test" }, runCompletion: false,
  }))
  expect(authored ? mocks.thin : mocks.authored).not.toHaveBeenCalled()
})
