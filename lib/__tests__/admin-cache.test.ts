import { beforeEach, describe, expect, it, vi } from "vitest"

const state = vi.hoisted(() => ({ method: null as string | null, outsideRequest: false, revalidated: [] as string[] }))

vi.mock("next/headers", () => ({
  headers: async () => {
    if (state.outsideRequest) throw new Error("headers was called outside a request scope")
    return new Headers(state.method ? { "x-groucho-method": state.method } : {})
  },
}))
vi.mock("next/cache", () => ({
  revalidateTag: (tag: string) => { state.revalidated.push(tag) },
  unstable_cache: (load: () => unknown) => load,
}))

import { forgetDashboardOnChange } from "@/lib/admin-cache"

describe("forgetDashboardOnChange", () => {
  beforeEach(() => {
    state.method = null
    state.outsideRequest = false
    state.revalidated = []
  })

  it("keeps what is cached when a route only reads", async () => {
    for (const method of ["GET", "HEAD", "OPTIONS", null]) {
      state.method = method
      await forgetDashboardOnChange("org-1")
    }
    expect(state.revalidated).toEqual([])
  })

  it("drops the organisation and the navigation when a route changes an organisation", async () => {
    for (const method of ["POST", "PATCH", "PUT", "DELETE"]) {
      state.revalidated = []
      state.method = method
      await forgetDashboardOnChange("org-1")
      expect(state.revalidated).toEqual(["dashboard-org:org-1", "dashboard-workspace"])
    }
  })

  it("drops everything when a platform route changes something", async () => {
    state.method = "POST"
    await forgetDashboardOnChange()
    expect(state.revalidated).toEqual(["dashboard-workspace"])
  })

  it("does nothing outside a request", async () => {
    state.outsideRequest = true
    await expect(forgetDashboardOnChange("org-1")).resolves.toBeUndefined()
    expect(state.revalidated).toEqual([])
  })
})
