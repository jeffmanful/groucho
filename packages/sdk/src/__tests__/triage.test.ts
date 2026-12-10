import { describe, expect, it, vi } from "vitest"
import { createClient } from "../client.js"
import { createGrouchoTriageRelay } from "../relay.js"
import {
  applyTriageToSubmissions,
  filterActiveTriageFindings,
  prepareSubmissionsForTriage,
  type SubmissionTriageResult,
  type TriageAction,
} from "../triage.js"

describe("prepareSubmissionsForTriage & applyTriageToSubmissions", () => {
  it("hashes sensitive email fields deterministically without mutating host rows", async () => {
    const hostRows = [
      {
        id: "101",
        artist_name: "Didi B",
        email: "didib@example.test",
        tracks: ["https://open.spotify.com/track/1"],
      },
      {
        id: "102",
        artist_name: "Didi B",
        email: "  DIDIB@example.test ",
        tracks: ["https://open.spotify.com/track/1"],
      },
      {
        id: "103",
        artist_name: "Amara K",
        email: "amara@example.test",
        contact: { email: "rep@example.test" },
        secret_token: "drop-me",
      },
    ]

    const sanitized = await prepareSubmissionsForTriage(hostRows, {
      hashFields: ["email", "contact.email"],
      omitFields: ["secret_token"],
      salt: "colors-proj",
    })

    // Original rows remain completely untouched with real emails intact
    expect(hostRows[0].email).toBe("didib@example.test")
    expect(hostRows[2].secret_token).toBe("drop-me")

    // Sanitized payload replaces emails with deterministic hashes and strips omitted fields
    expect(sanitized[0].email).toMatch(/^hashed:[a-f0-9]{16}$/)
    expect(sanitized[0].email).toBe(sanitized[1].email)
    expect(sanitized[2].email).not.toBe(sanitized[0].email)
    expect((sanitized[2].contact as Record<string, unknown>).email).toMatch(/^hashed:[a-f0-9]{16}$/)
    expect("secret_token" in sanitized[2]).toBe(false)
  })

  it("joins triage statuses back onto host rows while preserving host emails on kept & squashed entries", () => {
    const hostRows = [
      { id: "sub-1", artist_name: "Didi B", email: "artist@example.test" },
      { id: "sub-2", artist_name: "Didi B", email: "fan@example.test" },
      { id: "sub-3", artist_name: "Summer Joy", email: "summer@example.test" },
    ]

    const actions: TriageAction[] = [
      {
        id: "act-1",
        actionType: "squash",
        primarySubmissionId: "sub-1",
        targetSubmissionIds: ["sub-1", "sub-2"],
        squashedSubmissionIds: ["sub-2"],
        flag: "spam",
        note: "Consolidated campaign",
        createdAt: "2026-12-08T10:00:00Z",
        updatedAt: "2026-12-08T10:00:00Z",
      },
    ]

    const queue = applyTriageToSubmissions(hostRows, { actions })
    expect(queue.counts).toEqual({
      total: 3,
      visible: 2,
      squashed: 1,
      flagged: 1,
      noted: 1,
    })
    expect(queue.visibleRows.map((r) => r.id)).toEqual(["sub-1", "sub-3"])
    expect(queue.visibleRows[0].row.email).toBe("artist@example.test")
    expect(queue.visibleRows[0].squashedCount).toBe(1)
    expect(queue.visibleRows[0].squashedRows[0].email).toBe("fan@example.test")
    expect(queue.hiddenRows.map((r) => r.id)).toEqual(["sub-2"])
    expect(queue.hiddenRows[0].squashedInto).toBe("sub-1")
  })

  it("filters resolved or dismissed findings live", () => {
    const result = {
      configRevision: 1,
      generatedAt: "2026-12-08T10:00:00Z",
      summary: {},
      collisions: [
        {
          id: "c-1",
          fingerprint: "fp-1",
          category: "collision",
          confidence: "high",
          title: "Dup",
          reasoning: "Same",
          recommendedAction: "Squash",
          submissionIds: ["sub-1", "sub-2"],
          evidence: [],
          repeatedWorks: [],
          newWorks: [],
        },
      ],
      groups: [],
      possibleSpam: [
        {
          id: "s-1",
          fingerprint: "fp-2",
          category: "possible_spam",
          confidence: "high",
          title: "Burst",
          reasoning: "Fast",
          recommendedAction: "Flag",
          submissionIds: ["sub-3", "sub-4"],
          evidence: [],
          repeatedWorks: [],
          newWorks: [],
        },
      ],
      suppressedFindings: [],
    } as SubmissionTriageResult

    const actions: TriageAction[] = [
      {
        id: "a-1",
        actionType: "squash",
        fingerprint: "fp-1",
        primarySubmissionId: "sub-1",
        targetSubmissionIds: ["sub-1", "sub-2"],
        squashedSubmissionIds: ["sub-2"],
        createdAt: "2026-12-08T10:00:00Z",
        updatedAt: "2026-12-08T10:00:00Z",
      },
    ]

    const active = filterActiveTriageFindings(result, actions, new Set(["fp-2"]))
    expect(active.collisions).toHaveLength(0)
    expect(active.possibleSpam).toHaveLength(0)
  })
})

describe("client.triage & createGrouchoTriageRelay", () => {
  it("calls all triage endpoints with correct paths and methods", async () => {
    const calls: Array<{ url: string; method: string; body: string | null }> = []
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString()
      const method = init?.method ?? "GET"
      const body = typeof init?.body === "string" ? init.body : null
      calls.push({ url, method, body })

      if (method === "DELETE") {
        return new Response(null, { status: 204 })
      }
      return Response.json({
        latest: null,
        runs: [],
        actions: [],
        submissionStatuses: {},
        action: { id: "a-1", actionType: "squash", targetSubmissionIds: ["1", "2"], squashedSubmissionIds: ["2"], createdAt: "", updatedAt: "" },
      })
    })

    const client = createClient({
      baseUrl: "https://groucho.test",
      apiKey: "gk_test_sub",
      fetch: fetchMock as unknown as typeof fetch,
    })

    await client.triage.getRuns({ limit: 3 })
    await client.triage.analyze({ submissions: [{ id: "1" }] })
    await client.triage.createAction({
      actionType: "squash",
      primarySubmissionId: "1",
      targetSubmissionIds: ["1", "2"],
    })
    await client.triage.deleteAction("a-1")

    expect(calls[0]).toEqual({
      url: "https://groucho.test/v1/submissions/triage/runs?limit=3",
      method: "GET",
      body: null,
    })
    expect(calls[1].url).toBe("https://groucho.test/v1/submissions/triage/analyze")
    expect(calls[1].method).toBe("POST")
    expect(calls[2].url).toBe("https://groucho.test/v1/submissions/triage/actions")
    expect(calls[3]).toEqual({
      url: "https://groucho.test/v1/submissions/triage/actions/a-1",
      method: "DELETE",
      body: null,
    })
  })

  it("enforces admin authorize check, restricts paths to triage routes, and attaches API key", async () => {
    const upstreamCalls: Array<{ url: string; auth: string | null; cookie: string | null }> = []
    const relay = createGrouchoTriageRelay({
      baseUrl: "https://groucho.test",
      apiKey: "gk_live_submissions",
      authorize: (req) => req.headers.get("x-admin-session") === "ok",
      fetch: (async (url, init) => {
        const h = new Headers(init?.headers)
        upstreamCalls.push({
          url: url.toString(),
          auth: h.get("authorization"),
          cookie: h.get("cookie"),
        })
        return Response.json({ ok: true })
      }) as typeof fetch,
    })

    const denied = await relay(
      new Request("https://colors.app/api/groucho/triage/v1/submissions/triage/runs"),
      ["v1", "submissions", "triage", "runs"],
    )
    expect(denied.status).toBe(403)

    const wrongPath = await relay(
      new Request("https://colors.app/api/groucho/triage/v1/applications", {
        headers: { "x-admin-session": "ok" },
      }),
      ["v1", "applications"],
    )
    expect(wrongPath.status).toBe(404)

    const allowed = await relay(
      new Request("https://colors.app/api/groucho/triage/v1/submissions/triage/runs?limit=2", {
        headers: { "x-admin-session": "ok", cookie: "secret=1" },
      }),
      ["v1", "submissions", "triage", "runs"],
    )
    expect(allowed.status).toBe(200)
    expect(upstreamCalls[0]).toEqual({
      url: "https://groucho.test/v1/submissions/triage/runs?limit=2",
      auth: "Bearer gk_live_submissions",
      cookie: null,
    })
  })
})
