import { assessArtist } from "./artist-assessment"
import { artistProfiles } from "./artist-profiles"
import { createHash } from "node:crypto"
import { supabase } from "@/lib/supabase"
import type { SubmissionsKeyContext } from "@/lib/api-key-scopes"
import type { components } from "../../packages/sdk/src/generated/openapi"
import { findCandidateClusters } from "./candidates"
import { computeFindingFingerprint } from "./fingerprints"
import { getTriageConfig } from "./store"
import type { SubmissionTriageConfig } from "./types"

type Schema = components["schemas"]
type Row = Schema["IndexSync"]["rows"][number]
type Snapshot = NonNullable<Row["snapshot"]>
type Indexed = { external_id: string; snapshot: Snapshot }
const id = (value: unknown) => typeof value === "string" && /^[1-9]\d{0,15}$/.test(value) && Number.isSafeInteger(Number(value))
const token = (value: unknown) => value === null || typeof value === "string" && /^[0-9a-f]{64}$/.test(value)

function validArtist(value: Schema["ArtistContext"]) {
  if (!value || Object.keys(value).length !== 6 || !["manual", "automatic", "unlinked", "ambiguous"].includes(value.link)) return false
  if (![value.instagram, value.youtube, value.tiktok].every(check =>
    ["match", "conflict", "supplied", "directory_only", "missing", "invalid"].includes(check))) return false
  if (value.link !== "manual") return value.key === null && value.publishedShows === null
  return value.key !== null && token(value.key) && value.publishedShows !== null &&
    Number.isSafeInteger(value.publishedShows) && value.publishedShows >= 0
}

function validRow(row: Row) {
  if (!row || !id(row.id) || !Number.isSafeInteger(row.version) || row.version < 1) return false
  if (row.status !== "active") return ["archived", "deleted"].includes(row.status) && row.snapshot === undefined
  const s = row.snapshot
  return !!s && Object.keys(s).length === (s.artist === undefined ? 5 : 6) &&
    (s.artist === undefined || validArtist(s.artist)) && typeof s.created_at === "string" &&
    /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?(Z|[+-]\d\d:\d\d)$/.test(s.created_at) &&
    Number.isFinite(Date.parse(s.created_at)) && token(s.artist_name) && token(s.artist_id) && token(s.submitter) &&
    Array.isArray(s.tracks) && s.tracks.length <= 12 &&
    s.tracks.every(t => typeof t === "string" && /^https:\/\/work\.invalid\/[a-f0-9]{64}$/.test(t))
}

export function validIndexInput(op: string, body: unknown) {
  if (!body || typeof body !== "object" || Array.isArray(body)) return false
  const data = body as Record<string, unknown>
  switch (op) {
    case "sync": {
      const rows = data.rows
      return Array.isArray(rows) && rows.length > 0 && rows.length <= 250 &&
        rows.every(validRow) && new Set(rows.map(r => r.id)).size === rows.length
    }
    case "assess": return Object.keys(data).length === 1 && Array.isArray(data.ids) &&
      data.ids.length > 0 && data.ids.length <= 50 && data.ids.every(id)
    case "enrich":
    case "lookup": return Array.isArray(data.ids) && data.ids.length <= 50 && data.ids.every(id)
    case "process": return data.retry === undefined || typeof data.retry === "boolean"
    case "review":
      return typeof data.reviewId === "string" && /^[\da-f]{8}(-[\da-f]{4}){3}-[\da-f]{12}$/i.test(data.reviewId) &&
        typeof data.actor === "string" && /^[\w:-]{1,128}$/.test(data.actor) &&
        typeof data.fingerprint === "string" && /^[a-f0-9]{24}$/.test(data.fingerprint) &&
        typeof data.revision === "string" && /^[a-f0-9]{64}$/.test(data.revision) && typeof data.dismissed === "boolean"
    default: return false
  }
}

// The I2 projection has exactly four equality fields. Partition by any shared
// token first so evidence collection never scans unrelated artists per group.
// A shared submitter only puts rows in the same search space, not the same finding.
export function projectGroups(rows: Indexed[], config: SubmissionTriageConfig) {
  const fields = new Map(config.fields.map(f => [f.path, f.role]))
  if (fields.get("artist_id") !== "strong_id" || fields.get("artist_name") !== "subject_name" ||
      fields.get("tracks") !== "work_url" || fields.get("submitter") !== "submitter")
    throw new Error("Unexpected index mapping")
  const parent = rows.map((_, i) => i)
  const roots = new Map<string, number>()
  function root(i: number) {
    while (i !== parent[i]) {
      parent[i] = parent[parent[i]]
      i = parent[i]
    }
    return i
  }
  rows.forEach(({ snapshot: s }, i) => {
    for (const value of [s.artist_name, s.artist_id, s.submitter, ...s.tracks]) {
      if (!value) continue
      const previous = roots.get(value)
      if (previous === undefined) roots.set(value, i)
      else parent[root(i)] = root(previous)
    }
  })
  const partitions = new Map<number, Indexed[]>()
  rows.forEach((row, i) => {
    const r = root(i)
    const list = partitions.get(r) ?? []
    list.push(row)
    partitions.set(r, list)
  })
  const groups = []
  for (const partition of partitions.values()) {
    if (partition.length < 2) continue
    const submissions = partition.map(({ external_id, snapshot }) => ({
      id: external_id, submittedAt: snapshot.created_at, data: snapshot,
    }))
    const snapshots = new Map(partition.map(r => [r.external_id, r.snapshot]))
    for (const c of findCandidateClusters(submissions, config)) {
      const members = c.submissionIds.sort()
      const category = c.baselineCategory
      const fingerprint = computeFindingFingerprint(category, members)
      // Changes to directory context must not undo editorial grouping decisions.
      const revision = createHash("sha256").update(JSON.stringify([
        fingerprint, config.revision, members.map(key => {
          const source = { ...snapshots.get(key) }
          delete source.artist
          return source
        }),
      ])).digest("hex")
      groups.push({ fingerprint, revision, category, members, confidence: c.baselineConfidence,
        evidence: [...new Set(c.evidence.map(e => e.kind))] })
    }
  }
  return groups
}

export async function indexCommand(ctx: SubmissionsKeyContext, op: string, arg: unknown) {
  if (op === "assess") {
    const [profile] = await artistProfiles(ctx.organisationId, ctx.projectId, true)
    const evidence: Schema["ArtistEvidenceBatch"] = await runIndexRpc(ctx, "enrich", arg)
    const assessments = profile ? evidence.items.flatMap(item => assessArtist(item, profile) ?? []) : []
    return { evidence, assessments }
  }
  return runIndexRpc(ctx, op, arg)
}

async function runIndexRpc(ctx: SubmissionsKeyContext, op: string, arg: unknown) {
  const { data, error } = await supabase.rpc(op === "enrich" ? "submission_artist_evidence" : "submission_index_command", {
    p_org: ctx.organisationId, p_project: ctx.projectId, ...(op === "enrich" ? {} : { op }), arg,
  })
  if (error) throw error
  return data
}

export async function processIndex(ctx: SubmissionsKeyContext, input: unknown) {
  const claim = await indexCommand(ctx, "claim", input)
  if (claim?.error) return claim
  if (claim) {
    try {
      const config = await getTriageConfig(ctx.organisationId, ctx.projectId)
      if (!config || config.revision !== claim.revision) throw new Error("Configuration changed")
      const rows: Indexed[] = []
      let cursor = ""
      for (;;) {
        const { data, error } = await supabase.from("submission_index_rows")
          .select("external_id,snapshot").eq("project_id", ctx.projectId).eq("status", "active")
          .gt("external_id", cursor).order("external_id").limit(500)
        if (error) throw error
        if (!data.length) break
        rows.push(...data)
        cursor = data[data.length - 1].external_id
      }
      const groups = projectGroups(rows, config)
      const result = await indexCommand(ctx, "publish", { lease: claim.lease, groups })
      if (result.error) return result
    } catch (error) {
      await indexCommand(ctx, "fail", { lease: claim.lease })
      throw error
    }
  }
  return indexCommand(ctx, "lookup", { ids: [] })
}
