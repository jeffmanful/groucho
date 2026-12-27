import { describe, expect, it, vi } from "vitest"
import { assessArtist, colorsProfile, validProfile } from "@/lib/submission-triage/artist-assessment"
import { artistExamples } from "@/lib/submission-triage/artist-examples"
import { validIndexInput } from "@/lib/submission-triage/project-index"
import { POST } from "@/app/api/admin/organisations/[orgId]/projects/[projectId]/triage/assessment/route"

const mock = vi.hoisted(() => ({ route: vi.fn(), insert: vi.fn(), profiles: vi.fn() }))
vi.mock("@/lib/admin-project-route", () => ({ projectRoute: mock.route }))
vi.mock("@/lib/supabase", () => ({ supabase: { from: () => ({ insert: mock.insert }) } }))
vi.mock("@/lib/submission-triage/artist-profiles", () => ({ artistProfiles: mock.profiles }))

const profile = { ...colorsProfile, revision: 1 }
const nia = artistExamples[0][1]

describe("COLORS curation", () => {
  it("replays labelled submissions with resolvable reasons", () => {
    const run = () => artistExamples.map(([, e]) => assessArtist(e, profile))
    const first = run()
    expect(first).toEqual(run())
    expect(first.map(item => item?.action)).toEqual([
      "listen_new", "compare_links", "check_profiles", "verify_artist", "find_audio", "listen",
    ])
    first.forEach((item, i) => {
      expect(item?.reasons.length).toBeGreaterThan(0)
      const e = artistExamples[i][1]
      for (const reason of item!.reasons) {
        expect(reason.evidenceIds.length).toBeGreaterThan(0)
        for (const ref of reason.evidenceIds) {
          const [key, field] = ref.split("/")
          expect(key).toBe(e.id + "@" + e.version)
          expect(Object.hasOwn(e, field)).toBe(true)
        }
      }
    })
  })

  it("honours the preview, exclusions and unknown history", () => {
    const intake = { ...profile, objective: "intake" as const, revision: 2, showContext: false, checkProfiles: false }
    expect(assessArtist({ ...nia, instagram: "conflict" }, intake)).toMatchObject({
      action: "listen", profileRevision: 2, reasons: [{ evidenceIds: ["90002@1/workCount"] }],
    })
    expect(assessArtist({ ...nia, repeatedCount: null }, profile)?.action).toBe("listen")
    expect(assessArtist({ ...nia, link: "ambiguous", workCount: 0 }, profile)?.action).toBe("verify_artist")
    expect(assessArtist({ ...nia, uses: ["display"] }, profile)).toBeNull()
    const extra = { ...nia, followers: 1000000, subscribers: 99 }
    expect(assessArtist(extra, profile)).toEqual(assessArtist(nia, profile))
    expect(assessArtist({ ...nia, publishedShows: 0 }, profile)?.action).toBe("listen_new")
  })

  it("accepts only IDs from integrations and known profile controls from admins", () => {
    expect(validIndexInput("assess", { ids: ["1"] })).toBe(true)
    for (const ids of [[], [1], ["bad"], Array(51).fill("1")])
      expect(validIndexInput("assess", { ids })).toBe(false)
    expect(validIndexInput("assess", { ids: ["1"], profile })).toBe(false)
    expect(validProfile({ ...colorsProfile, rank: true })).toBe(false)
    expect(validProfile({ ...colorsProfile, objective: "constructor" })).toBe(false)
  })

  it("restricts publication to admins and refuses a stale base revision", async () => {
    const params = Promise.resolve({ orgId: "org", projectId: "project" })
    const publish = (baseRevision: number) => POST(new Request("https://example.test", {
      method: "POST", body: JSON.stringify({ baseRevision, profile: colorsProfile }),
    }), { params })
    mock.route.mockResolvedValueOnce({ ok: false, response: new Response(null, { status: 403 }) })
      .mockResolvedValue({ ok: true, value: { ...await params, actor: { email: "admin@example.test" } } })
    expect((await publish(0)).status).toBe(403)
    expect(mock.route).toHaveBeenCalledWith(params, "admin")
    mock.profiles.mockResolvedValue([profile])
    expect((await publish(0)).status).toBe(409)
    expect(mock.insert).not.toHaveBeenCalled()
    mock.insert.mockResolvedValue({ error: null })
    expect(await (await publish(1)).json()).toEqual({ ...profile, revision: 2 })
    expect(mock.insert).toHaveBeenCalledWith(expect.objectContaining({ organisation_id: "org", project_id: "project", revision: 2 }))
    mock.insert.mockResolvedValueOnce({ error: { code: "23505" } })
    expect((await publish(1)).status).toBe(409)
  })
})
