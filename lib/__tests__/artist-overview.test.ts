import { expect, it, vi } from "vitest"
import { GET } from "@/app/api/admin/organisations/[orgId]/projects/[projectId]/triage/intelligence/route"
import { sampleOverview } from "@/lib/submission-triage/artist-overview"
import { artistExamples } from "@/lib/submission-triage/artist-examples"
import { colorsProfile } from "@/lib/submission-triage/artist-assessment"

const mock = vi.hoisted(() => ({ route: vi.fn(), rpc: vi.fn(), profiles: vi.fn() }))
vi.mock("@/lib/admin-project-route", () => ({ projectRoute: mock.route }))
vi.mock("@/lib/supabase", () => ({ supabase: { rpc: mock.rpc } }))
vi.mock("@/lib/submission-triage/artist-profiles", () => ({ artistProfiles: mock.profiles }))

const params = Promise.resolve({ orgId: "o", projectId: "p" })
const read = (query = "") => GET(new Request("https://test.invalid/?" + query), { params })

it("protects the overview and limits requests to project filters", async () => {
  mock.route.mockResolvedValueOnce({ ok: false, response: new Response(null,{status:403}) })
    .mockResolvedValue({ ok: true, value: await params })
  expect((await read()).status).toBe(403)
  expect(mock.route).toHaveBeenCalledWith(params, "admin")
  for (const query of ["bucket=other", "page=0", "page=1.5"]) expect((await read(query)).status).toBe(400)
  expect(mock.rpc).not.toHaveBeenCalled()
})

it("shows evidence without inventing an unpublished assessment", async () => {
  mock.route.mockResolvedValue({ ok: true, value: await params })
  mock.rpc.mockResolvedValue({data: { state: "ready", items: [artistExamples[0][1]] }})
  mock.profiles.mockResolvedValueOnce([]).mockResolvedValue([{...colorsProfile,revision:5}])
  const response = await read("bucket=returning&page=2")
  expect(mock.rpc).toHaveBeenCalledWith("submission_artist_overview", {
    p_org:"o", p_project:"p", bucket:"returning", page_number:2,
  })
  expect(response.headers.get("cache-control")).toBe("no-store")
  expect(await response.json()).toMatchObject({ revision:null, rows:[{ assessment:null }] })
  expect(await (await read()).json()).toMatchObject({ revision:5, rows:[{ assessment:{ action:"listen_new" } }] })
})

it("keeps the six local examples distinct and filterable", () => {
  const data = sampleOverview("all")
  if (data.state !== "ready") throw Error("missing preview")
  expect(new Set(data.rows.map(row => row.evidence.id)).size).toBe(6)
  expect(sampleOverview("profiles")).toMatchObject({ rows:[{assessment:{action:"check_profiles"}}] })
  expect(sampleOverview("missing")).toMatchObject({ rows:[{assessment:{action:"find_audio"}}] })
})
