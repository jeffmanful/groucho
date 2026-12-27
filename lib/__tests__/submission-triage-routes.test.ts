import { NextRequest } from "next/server"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { COLORS_SAMPLE_SUBMISSIONS } from "@/lib/submission-triage/sample-fixtures"

const dbState = {
  apiKey: null as null | {
    id: string
    organisation_id: string
    project_id: string
    scopes?: string[]
  },
  configRow: null as null | Record<string, unknown>,
  dismissalRows: [] as Array<Record<string, unknown>>,
  actionRows: [] as Array<Record<string, unknown>>,
  runRows: [] as Array<Record<string, unknown>>,
  runCounter: 0,
  adminActor: { kind: "member", userId: "user-1", email: "curator@example.test" } as null | {
    kind: "member" | "platform"
    userId?: string
    email: string
  },
  isOrgMember: true,
  isOrgAdmin: true,
}

function makeChain(table: string) {
  const filters: Array<[string, unknown]> = []
  let isDelete = false
  let pendingUpdate: Record<string, unknown> | null = null
  let pendingInsert: Record<string, unknown> | null = null

  const execute = async () => {
    if (table === "api_keys") {
      return { data: dbState.apiKey, error: null }
    }
    if (table === "projects") {
      return { data: { id: "proj-1", organisation_id: "org-1", settings: {} }, error: null }
    }
    if (table === "submission_triage_configs") {
      if (pendingInsert) {
        dbState.configRow = { id: "cfg-1", ...pendingInsert }
        return { data: dbState.configRow, error: null }
      }
      if (pendingUpdate) {
        dbState.configRow = { ...(dbState.configRow ?? {}), ...pendingUpdate }
        return { data: dbState.configRow, error: null }
      }
      return { data: dbState.configRow, error: null }
    }
    if (table === "submission_triage_dismissals") {
      if (isDelete) {
        const idFilter = filters.find(([col]) => col === "id")?.[1]
        const before = dbState.dismissalRows.length
        dbState.dismissalRows = dbState.dismissalRows.filter((r) => r.id !== idFilter)
        return { data: dbState.dismissalRows.length < before ? [{ id: idFilter }] : [], error: null }
      }
      if (pendingInsert) {
        const row = {
          id: `d-${dbState.dismissalRows.length + 1}`,
          created_at: "2026-12-08T10:00:00Z",
          ...pendingInsert,
        }
        dbState.dismissalRows.push(row)
        return { data: row, error: null }
      }
      const fp = filters.find(([col]) => col === "fingerprint")?.[1]
      if (fp) {
        const found = dbState.dismissalRows.find((r) => r.fingerprint === fp) ?? null
        return { data: found, error: null }
      }
      return { data: dbState.dismissalRows, error: null }
    }
    if (table === "submission_triage_runs") {
      if (pendingInsert) {
        dbState.runCounter += 1
        const row = {
          id: `run-${dbState.runCounter}`,
          created_at: "2026-12-08T10:00:00Z",
          ...pendingInsert,
        }
        dbState.runRows.unshift(row)
        return { data: { id: row.id }, error: null }
      }
      return { data: dbState.runRows, error: null }
    }
    if (table === "submission_triage_actions") {
      const idFilter = filters.find(([col]) => col === "id")?.[1]
      if (isDelete) {
        const before = dbState.actionRows.length
        dbState.actionRows = dbState.actionRows.filter((r) => r.id !== idFilter)
        return { data: dbState.actionRows.length < before ? [{ id: idFilter }] : [], error: null }
      }
      if (pendingInsert) {
        const row = {
          id: `act-${dbState.actionRows.length + 1}`,
          created_at: "2026-12-08T10:00:00Z",
          updated_at: "2026-12-08T10:00:00Z",
          ...pendingInsert,
        }
        dbState.actionRows.push(row)
        return { data: row, error: null }
      }
      if (pendingUpdate) {
        const idx = dbState.actionRows.findIndex((r) => r.id === idFilter)
        if (idx === -1) return { data: null, error: null }
        dbState.actionRows[idx] = { ...dbState.actionRows[idx], ...pendingUpdate }
        return { data: dbState.actionRows[idx], error: null }
      }
      if (idFilter) {
        return { data: dbState.actionRows.find((r) => r.id === idFilter) ?? null, error: null }
      }
      return { data: dbState.actionRows, error: null }
    }
    return { data: null, error: null }
  }

  const builder: Record<string, unknown> = {
    select: () => builder,
    eq: (col: string, val: unknown) => {
      filters.push([col, val])
      return builder
    },
    is: () => builder,
    order: () => builder,
    limit: () => builder,
    insert: (row: Record<string, unknown>) => {
      pendingInsert = row
      return builder
    },
    update: (row: Record<string, unknown>) => {
      pendingUpdate = row
      return builder
    },
    delete: () => {
      isDelete = true
      return builder
    },
    maybeSingle: () => execute(),
    single: () => execute(),
    then: (resolve: (v: unknown) => void, reject?: (e: unknown) => void) =>
      execute().then(resolve, reject),
  }

  return builder
}

vi.mock("@/lib/supabase", () => ({
  supabase: {
    from: (table: string) => makeChain(table),
  },
}))

vi.mock("@/lib/admin-actor", () => ({
  resolveAdminActor: vi.fn(async () => dbState.adminActor),
}))

vi.mock("@/lib/org-access", () => ({
  unauthorized: () => new Response(JSON.stringify({ error: "Unauthorized" }), { status: 401 }),
  requireOrgMember: vi.fn(async () =>
    dbState.isOrgMember ? null : new Response(JSON.stringify({ error: "Forbidden" }), { status: 403 }),
  ),
  requireOrgAdmin: vi.fn(async () =>
    dbState.isOrgAdmin ? null : new Response(JSON.stringify({ error: "Forbidden" }), { status: 403 }),
  ),
}))

vi.mock("@/lib/entries", () => ({
  parseEntryInput: vi.fn(() => ({
    ok: true,
    value: { email: "a@example.test", name: "A", phone: null, socials: [], fields: {} },
  })),
  createEntry: vi.fn(async () => ({ ok: true, id: "entry-1", created: true })),
}))

vi.mock("@/lib/applicant-signals", () => ({
  readApplicantSignals: vi.fn(() => ({})),
  scheduleApplicantSignals: vi.fn(),
}))

beforeEach(() => {
  dbState.apiKey = {
    id: "key-sub-1",
    organisation_id: "org-1",
    project_id: "proj-1",
    scopes: ["submissions"],
  }
  dbState.configRow = null
  dbState.dismissalRows = []
  dbState.actionRows = []
  dbState.runRows = []
  dbState.runCounter = 0
  dbState.adminActor = { kind: "member", userId: "user-1", email: "curator@example.test" }
  dbState.isOrgMember = true
  dbState.isOrgAdmin = true
  delete process.env.ANTHROPIC_API_KEY
})

describe("bidirectional API key scope isolation", () => {
  it("parses submissions scope alongside conversations and applications", async () => {
    const { parseApiKeyScopes } = await import("@/lib/api-key-scopes")
    expect(parseApiKeyScopes(["submissions"])).toEqual(["submissions"])
    expect(parseApiKeyScopes(["submissions", "applications"])).toBeNull()
  })

  it("blocks conversations and applications keys on /v1/submissions/triage/*", async () => {
    const { GET } = await import("@/app/v1/submissions/triage/config/route")

    const unauth = await GET(new NextRequest("http://localhost/v1/submissions/triage/config"))
    expect(unauth.status).toBe(401)

    dbState.apiKey = { id: "k1", organisation_id: "org-1", project_id: "proj-1", scopes: ["conversations"] }
    const convRes = await GET(
      new NextRequest("http://localhost/v1/submissions/triage/config", {
        headers: { Authorization: "Bearer gk_test_conv" },
      }),
    )
    expect(convRes.status).toBe(403)

    dbState.apiKey = { id: "k2", organisation_id: "org-1", project_id: "proj-1", scopes: ["applications"] }
    const appRes = await GET(
      new NextRequest("http://localhost/v1/submissions/triage/config", {
        headers: { Authorization: "Bearer gk_test_app" },
      }),
    )
    expect(appRes.status).toBe(403)
  })

  it("blocks submissions keys from /v1/entries and /v1/applications", async () => {
    const { POST: entriesPost } = await import("@/app/v1/entries/route")
    const { GET: appsGet } = await import("@/app/v1/applications/route")

    const entryRes = await entriesPost(
      new NextRequest("http://localhost/v1/entries", {
        method: "POST",
        headers: {
          Authorization: "Bearer gk_test_sub",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ sessionId: "session-12345678", applicant: { email: "a@b.test" } }),
      }),
    )
    expect(entryRes.status).toBe(403)

    const appsRes = await appsGet(
      new NextRequest("http://localhost/v1/applications", {
        headers: { Authorization: "Bearer gk_test_sub" },
      }),
    )
    expect(appsRes.status).toBe(403)
  })
})

describe("/v1/submissions/triage/* end-to-end flow & rate limiting", () => {
  it("discovers schema, analyzes batch, records/deletes dismissals, and enforces 429 Retry-After", async () => {
    const { POST: discoverPost } = await import("@/app/v1/submissions/triage/discover/route")
    const { POST: analyzePost } = await import("@/app/v1/submissions/triage/analyze/route")
    const { POST: dismissPost, GET: dismissGet } = await import(
      "@/app/v1/submissions/triage/dismissals/route"
    )
    const { DELETE: dismissDelete } = await import(
      "@/app/v1/submissions/triage/dismissals/[dismissalId]/route"
    )

    // Analyze before discover fails with 400
    const earlyAnalyze = await analyzePost(
      new NextRequest("http://localhost/v1/submissions/triage/analyze", {
        method: "POST",
        headers: { Authorization: "Bearer gk_test_sub", "Content-Type": "application/json" },
        body: JSON.stringify({ submissions: COLORS_SAMPLE_SUBMISSIONS, useAi: false }),
      }),
    )
    expect(earlyAnalyze.status).toBe(400)

    // Discover schema
    const discoverRes = await discoverPost(
      new NextRequest("http://localhost/v1/submissions/triage/discover", {
        method: "POST",
        headers: { Authorization: "Bearer gk_test_sub", "Content-Type": "application/json" },
        body: JSON.stringify({
          sampleSubmissions: COLORS_SAMPLE_SUBMISSIONS,
          projectContext: "COLORS submissions",
          useAi: false,
        }),
      }),
    )
    expect(discoverRes.status).toBe(200)
    const discoverBody = await discoverRes.json()
    expect(discoverBody.config.revision).toBe(1)

    // Analyze batch
    const analyzeRes = await analyzePost(
      new NextRequest("http://localhost/v1/submissions/triage/analyze", {
        method: "POST",
        headers: { Authorization: "Bearer gk_test_sub", "Content-Type": "application/json" },
        body: JSON.stringify({ submissions: COLORS_SAMPLE_SUBMISSIONS, useAi: false }),
      }),
    )
    expect(analyzeRes.status).toBe(200)
    const analyzeBody = await analyzeRes.json()
    expect(analyzeBody.summary.collisionCount).toBeGreaterThan(0)
    expect(analyzeBody.summary.groupCount).toBeGreaterThan(0)
    expect(analyzeBody.summary.possibleSpamCount).toBeGreaterThan(0)

    // Dismiss first collision (201 then idempotent 200)
    const target = analyzeBody.collisions[0]
    const d1 = await dismissPost(
      new NextRequest("http://localhost/v1/submissions/triage/dismissals", {
        method: "POST",
        headers: { Authorization: "Bearer gk_test_sub", "Content-Type": "application/json" },
        body: JSON.stringify({
          fingerprint: target.fingerprint,
          category: target.category,
          submissionIds: target.submissionIds,
          reason: "Reviewed manually",
        }),
      }),
    )
    expect(d1.status).toBe(201)
    const d1Body = await d1.json()

    const d2 = await dismissPost(
      new NextRequest("http://localhost/v1/submissions/triage/dismissals", {
        method: "POST",
        headers: { Authorization: "Bearer gk_test_sub", "Content-Type": "application/json" },
        body: JSON.stringify({
          fingerprint: target.fingerprint,
          category: target.category,
          submissionIds: target.submissionIds,
        }),
      }),
    )
    expect(d2.status).toBe(200)

    const listRes = await dismissGet(
      new NextRequest("http://localhost/v1/submissions/triage/dismissals", {
        headers: { Authorization: "Bearer gk_test_sub" },
      }),
    )
    expect((await listRes.json()).dismissals).toHaveLength(1)

    const delRes = await dismissDelete(
      new NextRequest(`http://localhost/v1/submissions/triage/dismissals/${d1Body.dismissal.id}`, {
        method: "DELETE",
        headers: { Authorization: "Bearer gk_test_sub" },
      }),
      { params: Promise.resolve({ dismissalId: d1Body.dismissal.id }) },
    )
    expect(delRes.status).toBe(204)

    // Rate limit enforcement with Retry-After
    process.env.GROUCHO_RL_SUBMISSIONS_PER_MINUTE = "1"
    dbState.apiKey = { id: "key-rl-test", organisation_id: "org-1", project_id: "proj-1", scopes: ["submissions"] }
    const first = await dismissGet(
      new NextRequest("http://localhost/v1/submissions/triage/dismissals", {
        headers: { Authorization: "Bearer gk_test_rl" },
      }),
    )
    expect(first.status).toBe(200)
    const second = await dismissGet(
      new NextRequest("http://localhost/v1/submissions/triage/dismissals", {
        headers: { Authorization: "Bearer gk_test_rl" },
      }),
    )
    expect(second.status).toBe(429)
    expect(second.headers.get("Retry-After")).toBeTruthy()
    delete process.env.GROUCHO_RL_SUBMISSIONS_PER_MINUTE
  })
})

describe("admin triage routes authorization", () => {
  it("enforces admin role on discover and member role on analyze", async () => {
    const { POST: adminDiscover } = await import(
      "@/app/api/admin/organisations/[orgId]/projects/[projectId]/triage/discover/route"
    )
    const { GET: adminGet } = await import(
      "@/app/api/admin/organisations/[orgId]/projects/[projectId]/triage/route"
    )

    dbState.isOrgAdmin = false
    const denied = await adminDiscover(
      new Request("http://localhost/api/admin/organisations/org-1/projects/proj-1/triage/discover", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sampleSubmissions: COLORS_SAMPLE_SUBMISSIONS, useAi: false }),
      }),
      { params: Promise.resolve({ orgId: "org-1", projectId: "proj-1" }) },
    )
    expect(denied.status).toBe(403)

    const allowed = await adminGet(
      new Request("http://localhost/api/admin/organisations/org-1/projects/proj-1/triage"),
      { params: Promise.resolve({ orgId: "org-1", projectId: "proj-1" }) },
    )
    expect(allowed.status).toBe(200)
  })
})

describe("triage squash, flag, and note actions routes", () => {
  it("creates, lists, edits, and deletes actions via /v1/submissions/triage/actions and admin routes", async () => {
    const { GET: v1Get, POST: v1Post } = await import("@/app/v1/submissions/triage/actions/route")
    const { PATCH: v1Patch, DELETE: v1Delete } = await import(
      "@/app/v1/submissions/triage/actions/[actionId]/route"
    )
    const { POST: adminPost } = await import(
      "@/app/api/admin/organisations/[orgId]/projects/[projectId]/triage/actions/route"
    )
    const { PATCH: adminPatch, DELETE: adminDelete } = await import(
      "@/app/api/admin/organisations/[orgId]/projects/[projectId]/triage/actions/[actionId]/route"
    )

    // Create squash action via /v1
    const created = await v1Post(
      new NextRequest("http://localhost/v1/submissions/triage/actions", {
        method: "POST",
        headers: { Authorization: "Bearer gk_test_sub", "Content-Type": "application/json" },
        body: JSON.stringify({
          actionType: "squash",
          primarySubmissionId: "sub-105",
          targetSubmissionIds: ["sub-105", "sub-106", "sub-107"],
          flag: "spam",
          note: "Didi B spam burst squashed",
        }),
      }),
    )
    expect(created.status).toBe(201)
    const createdBody = await created.json()
    expect(createdBody.action.squashedSubmissionIds).toEqual(["sub-106", "sub-107"])
    expect(createdBody.submissionStatuses["sub-105"].state).toBe("kept")
    expect(createdBody.submissionStatuses["sub-106"].state).toBe("squashed")

    // List via /v1
    const listed = await v1Get(
      new NextRequest("http://localhost/v1/submissions/triage/actions", {
        headers: { Authorization: "Bearer gk_test_sub" },
      }),
    )
    expect(listed.status).toBe(200)
    expect((await listed.json()).actions).toHaveLength(1)

    // Edit note via /v1 PATCH
    const patched = await v1Patch(
      new NextRequest(`http://localhost/v1/submissions/triage/actions/${createdBody.action.id}`, {
        method: "PATCH",
        headers: { Authorization: "Bearer gk_test_sub", "Content-Type": "application/json" },
        body: JSON.stringify({ note: "Updated spam note" }),
      }),
      { params: Promise.resolve({ actionId: createdBody.action.id }) },
    )
    expect(patched.status).toBe(200)
    expect((await patched.json()).action.note).toBe("Updated spam note")

    // Admin route create + patch + delete
    const adminCreated = await adminPost(
      new Request("http://localhost/api/admin/organisations/org-1/projects/proj-1/triage/actions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          actionType: "flag",
          targetSubmissionIds: ["sub-101"],
          flag: "duplicate",
          note: "Duplicate track",
        }),
      }),
      { params: Promise.resolve({ orgId: "org-1", projectId: "proj-1" }) },
    )
    expect(adminCreated.status).toBe(201)
    const adminBody = await adminCreated.json()

    const adminPatched = await adminPatch(
      new Request(
        `http://localhost/api/admin/organisations/org-1/projects/proj-1/triage/actions/${adminBody.action.id}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ note: "Confirmed duplicate" }),
        },
      ),
      { params: Promise.resolve({ orgId: "org-1", projectId: "proj-1", actionId: adminBody.action.id }) },
    )
    expect(adminPatched.status).toBe(200)

    const adminDeleted = await adminDelete(
      new Request(
        `http://localhost/api/admin/organisations/org-1/projects/proj-1/triage/actions/${adminBody.action.id}`,
        { method: "DELETE" },
      ),
      { params: Promise.resolve({ orgId: "org-1", projectId: "proj-1", actionId: adminBody.action.id }) },
    )
    expect(adminDeleted.status).toBe(204)

    const v1Deleted = await v1Delete(
      new NextRequest(`http://localhost/v1/submissions/triage/actions/${createdBody.action.id}`, {
        method: "DELETE",
        headers: { Authorization: "Bearer gk_test_sub" },
      }),
      { params: Promise.resolve({ actionId: createdBody.action.id }) },
    )
    expect(v1Deleted.status).toBe(204)

    // Wrong scope rejected
    dbState.apiKey = { id: "k-app", organisation_id: "org-1", project_id: "proj-1", scopes: ["applications"] }
    const forbidden = await v1Get(
      new NextRequest("http://localhost/v1/submissions/triage/actions", {
        headers: { Authorization: "Bearer gk_test_app" },
      }),
    )
    expect(forbidden.status).toBe(403)
  })

  it("supports GET /v1/submissions/triage/runs and includeCleanedRecords without storing PII", async () => {
    const { POST: analyzePost } = await import("@/app/v1/submissions/triage/analyze/route")
    const { GET: runsGet } = await import("@/app/v1/submissions/triage/runs/route")

    const analyzeRes = await analyzePost(
      new NextRequest("http://localhost/v1/submissions/triage/analyze", {
        method: "POST",
        headers: {
          Authorization: "Bearer gk_test_sub",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          submissions: COLORS_SAMPLE_SUBMISSIONS,
          autoDiscover: true,
          useAi: false,
          includeCleanedRecords: true,
        }),
      }),
    )
    expect(analyzeRes.status).toBe(200)
    const analyzeBody = await analyzeRes.json()
    expect(analyzeBody.cleanedQueue).toBeDefined()
    expect(analyzeBody.cleanedQueue.keptCount).toBe(COLORS_SAMPLE_SUBMISSIONS.length)
    expect(Array.isArray(analyzeBody.cleanedRecords)).toBe(true)
    expect(analyzeBody.cleanedRecords).toHaveLength(COLORS_SAMPLE_SUBMISSIONS.length)

    // Persisted run row must NOT contain cleanedRecords or raw submitter emails
    expect(dbState.runRows).toHaveLength(1)
    const storedSerialized = JSON.stringify(dbState.runRows[0])
    expect(storedSerialized).not.toContain("cleanedRecords")
    expect(storedSerialized).not.toContain("didi@example.test")

    const runsRes = await runsGet(
      new NextRequest("http://localhost/v1/submissions/triage/runs?limit=5", {
        headers: { Authorization: "Bearer gk_test_sub" },
      }),
    )
    expect(runsRes.status).toBe(200)
    const runsBody = await runsRes.json()
    expect(runsBody.latest?.id).toBe("run-1")
    expect(runsBody.runs).toHaveLength(1)
    expect(Array.isArray(runsBody.actions)).toBe(true)
    expect(runsBody.submissionStatuses).toBeDefined()

    // Applications key rejected on /runs
    dbState.apiKey = { id: "k-app", organisation_id: "org-1", project_id: "proj-1", scopes: ["applications"] }
    const forbiddenRuns = await runsGet(
      new NextRequest("http://localhost/v1/submissions/triage/runs", {
        headers: { Authorization: "Bearer gk_test_app" },
      }),
    )
    expect(forbiddenRuns.status).toBe(403)
  })
})

it("replays the COLORS Admin pilot batch through the server SDK, saved check, dismissal and undo", async () => {
  const { createClient } = await import("../../packages/sdk/src/client")
  const { default: fixture } = await import("./colors-triage-batch.json")
  const config = await import("@/app/v1/submissions/triage/config/route")
  const analyze = await import("@/app/v1/submissions/triage/analyze/route")
  const runs = await import("@/app/v1/submissions/triage/runs/route")
  const dismissals = await import("@/app/v1/submissions/triage/dismissals/route")
  const undo = await import("@/app/v1/submissions/triage/dismissals/[dismissalId]/route")
  const api = createClient({
    baseUrl: "http://localhost",
    apiKey: "gk_test_sub",
    fetch: async (url, init) => {
      const request = new NextRequest(new Request(String(url), init))
      const route = request.nextUrl.pathname.split("/").pop()!
      if (route === "config") return request.method === "GET" ? config.GET(request) : config.PUT(request)
      if (route === "analyze") return analyze.POST(request)
      if (route === "runs") return runs.GET(request)
      if (route === "dismissals") return request.method === "POST" ? dismissals.POST(request) : dismissals.GET(request)
      if (request.method === "DELETE") return undo.DELETE(request, { params: Promise.resolve({ dismissalId: route }) })
      throw Error("Unexpected pilot request")
    },
  }).triage
  await api.updateConfig(fixture.mapping as Parameters<typeof api.updateConfig>[0])
  expect((await api.getConfig()).config).toMatchObject(fixture.mapping)
  const check = () => api.analyze({ submissions: fixture.submissions, useAi: false, saveRun: true })
  const first = await check()
  const { latest } = await api.getRuns({ limit: 1 })
  expect(first.runId).toBeTruthy()
  expect(latest?.id).toBe(first.runId)
  expect(latest?.result.collisions).toEqual(first.collisions)
  expect(Object.keys(latest?.result.submissionLabels ?? {})).toHaveLength(15)
  const members = (items: typeof first.groups) => items.map(f => f.submissionIds)
  expect(first.summary).toMatchObject({ totalSubmissions: 15, collisionCount: 2, groupCount: 2, possibleSpamCount: 1 })
  expect(members(first.groups)).toContainEqual(["90007", "90008"])
  const collaboration = first.collisions.find(f => f.submissionIds.includes("90009"))
  expect(collaboration?.evidence.map(e => e.kind)).toContain("conflicting_identities")
  const flagged = [...first.groups, ...first.possibleSpam, ...first.collisions].flatMap(f => f.submissionIds)
  for (const control of ["90005", "90006", "90014", "90015"]) expect(flagged).not.toContain(control)
  expect(members(first.collisions)).toContainEqual(["90001", "90002"])
  expect(members(first.groups)).toContainEqual(["90003", "90004"])
  expect(members(first.possibleSpam)).toContainEqual(["90011", "90012", "90013"])
  const match = first.collisions.find(f => f.submissionIds.includes("90001"))!
  const { dismissal } = await api.createDismissal({
    fingerprint: match.fingerprint, submissionIds: match.submissionIds, category: match.category, actorId: "curator",
  })
  expect((await api.listDismissals()).dismissals).toHaveLength(1)
  expect(members((await check()).collisions)).not.toContainEqual(match.submissionIds)
  await api.deleteDismissal(dismissal.id)
  expect(members((await check()).collisions)).toContainEqual(match.submissionIds)
})

it("keeps project index operations behind submissions credentials and hides internal job commands", async () => {
  const { POST } = await import("@/app/v1/submissions/index/[operation]/route")
  const request = async (operation: string, body: object) => POST(
    new NextRequest("http://localhost/v1/submissions/index/" + operation, {
      method: "POST", headers: { Authorization: "Bearer gk_test_sub" }, body: JSON.stringify(body),
    }), { params: Promise.resolve({ operation }) },
  )
  expect((await request("publish", { groups: [] })).status).toBe(400)
  expect((await request("sync", { rows: [] })).status).toBe(400)
  dbState.apiKey!.scopes = ["applications"]
  expect((await request("lookup", { ids: ["1"] })).status).toBe(403)
  dbState.apiKey = null
  expect((await request("process", {})).status).toBe(401)
})
