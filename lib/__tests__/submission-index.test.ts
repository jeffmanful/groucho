import { describe, expect, it, vi } from "vitest"
import { createHash } from "node:crypto"
import { DEFAULT_TRIAGE_RULES, type SubmissionTriageConfig } from "@/lib/submission-triage/types"
import { processIndex, projectGroups, validIndexInput } from "@/lib/submission-triage/project-index"
import batch from "./colors-triage-batch.json"

const mock = vi.hoisted(() => ({ rpc: vi.fn(), from: vi.fn(), config: vi.fn() }))
vi.mock("@/lib/supabase", () => ({ supabase: mock }))
vi.mock("@/lib/submission-triage/store", () => ({ getTriageConfig: mock.config }))

const config = { ...batch.mapping, rules: DEFAULT_TRIAGE_RULES, revision: 1 } as SubmissionTriageConfig
function makeRow(i: number, artist = i) {
  const token = createHash("sha256").update(String(artist)).digest("hex")
  return { external_id: String(i), snapshot: {
    created_at: "2026-11-01T09:00:00.000Z", artist_name: token, artist_id: token,
    submitter: null, tracks: ["https://work.invalid/" + token],
  } }
}

describe("project-wide submission intelligence", () => {
  it("matches across 10,001 rows and recomputes both sides of a moved link", () => {
    const rows = Array.from({ length: 10001 }, (_, i) => makeRow(i + 1))
    rows[10000] = makeRow(10001, 1)
    expect(projectGroups(rows, config)).toMatchObject([{ category:"collision", members:["1","10001"] }])
    rows[10000] = makeRow(10001, 1000)
    expect(projectGroups(rows, config)).toMatchObject([{ members:["1000","10001"] }])
    rows.pop()
    expect(projectGroups(rows, config)).toEqual([])
  })

  it("preserves deterministic pilot grouping and stable evidence regardless of batch order", () => {
    const rows = batch.submissions.map(({id, ...snapshot}) => ({ external_id:id, snapshot }))
    const groups = projectGroups(rows, config)
    expect(groups.map(g=>g.category).sort()).toEqual(["collision","collision","group","group","possible_spam"])
    expect(projectGroups([...rows].reverse(), config).map(g=>g.revision).sort()).toEqual(groups.map(g=>g.revision).sort())
  })

  it("accepts only versioned token projections and rejects internal worker commands", () => {
    const row = { id:"1", version:1, status:"active", snapshot:makeRow(1).snapshot }
    expect(validIndexInput("sync",{rows:[row]})).toBe(true)
    for (const snapshot of [{...row.snapshot,submitter:"private@example.test"}, {...row.snapshot,notes:"private"},
      {...row.snapshot,tracks:["https://audio.example.test/private"]}, null]) {
      expect(validIndexInput("sync",{ rows:[{...row,snapshot}] })).toBe(false)
    }
    expect(validIndexInput("sync",{rows:[row,row]})).toBe(false)
    expect(validIndexInput("sync",{rows:[{...row,status:"deleted"}]})).toBe(false)
    expect(validIndexInput("publish",{})).toBe(false)
    expect(validIndexInput("lookup",{ids:Array(51).fill("1")})).toBe(false)
  })

  it("follows the database cursor through short pages and publishes once under the claimed lease", async () => {
    const rows = [makeRow(1),makeRow(2),makeRow(3,1)]
    mock.config.mockResolvedValue(config)
    mock.rpc.mockImplementation(async (_, {op}) => ({data:op === "claim" ? {lease:"claimed",revision:1} : {}}))
    mock.from.mockImplementation(() => {
      let after = ""
      const query = {
        select:()=>query,eq:()=>query,order:()=>query,
        gt:(_:string, key:string)=>{after=key; return query},
        limit:async()=>({data:rows.filter(r=>r.external_id>after).slice(0,1)}),
      }
      return query
    })
    await processIndex({organisationId:"o",projectId:"p",apiKeyId:"k"}, {})
    expect(mock.from).toHaveBeenCalledTimes(4)
    expect(mock.rpc.mock.calls.map(([,args])=>args.op)).toEqual(["claim","publish","lookup"])
    expect(mock.rpc.mock.calls[1][1].arg).toMatchObject({lease:"claimed",groups:[{members:["1","3"]}]})
  })
})

it("permits only structured context and keeps profile edits independent from grouping feedback", () => {
  const artist = { key:"a".repeat(64), link:"manual" as const, publishedShows:1,
    instagram:"match" as const, youtube:"conflict" as const, tiktok:"missing" as const }
  const row = { id:"1", version:7, status:"active", snapshot:makeRow(1).snapshot }
  const valid = (context: unknown) => validIndexInput("sync",{rows:[{...row,snapshot:{...row.snapshot,artist:context}}]})
  expect(valid(artist)).toBe(true)
  expect(valid({...artist,link:"automatic"})).toBe(false)
  expect(valid({...artist,key:"unhashed"})).toBe(false)
  expect(valid({...artist,followers:123})).toBe(false)
  expect(valid({...artist,instagram:"@artist"})).toBe(false)
  expect(validIndexInput("enrich",{ids:["1","2"]})).toBe(true)
  const original = [makeRow(1),makeRow(2,1)]
  expect(projectGroups(original.map(r=>({...r,snapshot:{...r.snapshot,artist}})), config))
    .toEqual(projectGroups(original,config))
})
