import { redactPiiInText } from "@/lib/profile-extraction"
import {
  DEFAULT_TRIAGE_RULES,
  type SampleFieldSummary,
  type SampleShapeSummary,
  type SampleValueType,
  type TriageClarifyingQuestion,
  type TriageFieldMapping,
  type TriageFieldRole,
  type TriageRules,
} from "@/lib/submission-triage/types"

const MAX_TRAVERSE_DEPTH = 5
const URL_VALUE_RE = /^(?:https?:\/\/|www\.|(?:instagram|tiktok|soundcloud|youtube|youtu\.be|open\.spotify|music\.apple|bandcamp|x\.com|twitter\.com)\S*)/i
const EMAIL_VALUE_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}(?::?\d{2})?)?)?$/

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value)
}

function unwrapScalarValues(str: string): string[] {
  const trimmed = str.trim()
  if (!trimmed) return []
  if (trimmed.startsWith("[") && trimmed.endsWith("]")) {
    try {
      const parsed = JSON.parse(trimmed)
      if (Array.isArray(parsed)) {
        return parsed
          .filter(
            (item): item is string | number | boolean =>
              typeof item === "string" || typeof item === "number" || typeof item === "boolean",
          )
          .map((item) => String(item).trim())
          .filter(Boolean)
          .slice(0, 50)
      }
    } catch {
      // Not valid JSON array — treat as literal string.
    }
  }
  return [trimmed]
}

function classifyScalar(val: string | number | boolean): SampleValueType {
  if (typeof val === "number") return "number"
  if (typeof val === "boolean") return "boolean"
  const s = val.trim()
  if (EMAIL_VALUE_RE.test(s)) return "email"
  if (URL_VALUE_RE.test(s)) return "url"
  if (ISO_DATE_RE.test(s) && Number.isFinite(Date.parse(s))) return "iso_date"
  return "string"
}

function collectRecordPaths(
  value: unknown,
  prefix: string,
  depth: number,
  perRecord: Map<string, Array<{ type: SampleValueType; raw: string }>>,
): void {
  if (depth > MAX_TRAVERSE_DEPTH || value === null || value === undefined) return

  if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
    if (!prefix) return
    const items =
      typeof value === "string" ? unwrapScalarValues(value) : [String(value).trim()]
    if (items.length === 0) return
    const list = perRecord.get(prefix) ?? []
    for (const item of items) {
      if (!item) continue
      list.push({ type: classifyScalar(item), raw: item })
    }
    perRecord.set(prefix, list)
    return
  }

  if (Array.isArray(value)) {
    const arrayPath = prefix ? `${prefix}[]` : "[]"
    for (const item of value) {
      collectRecordPaths(item, arrayPath, depth + 1, perRecord)
    }
    return
  }

  if (isPlainRecord(value)) {
    for (const [key, child] of Object.entries(value)) {
      const nextPath = prefix ? `${prefix}.${key}` : key
      collectRecordPaths(child, nextPath, depth + 1, perRecord)
    }
  }
}

/**
 * Extracts all non-empty string values for a dot-path (supporting `[]` array wildcards)
 * from a submission data object.
 */
export function extractPathValues(record: Record<string, unknown>, dotPath: string): string[] {
  const segments = dotPath.split(".").filter(Boolean)
  const out: string[] = []

  function walk(node: unknown, idx: number): void {
    if (node === null || node === undefined) return
    if (idx >= segments.length) {
      if (typeof node === "string") {
        for (const item of unwrapScalarValues(node)) {
          if (item) out.push(item)
        }
      } else if (typeof node === "number" || typeof node === "boolean") {
        const text = String(node).trim()
        if (text) out.push(text)
      }
      return
    }

    const seg = segments[idx]
    const expectsArray = seg.endsWith("[]")
    const key = expectsArray ? seg.slice(0, -2) : seg

    if (key) {
      if (!isPlainRecord(node)) return
      node = node[key]
      if (node === null || node === undefined) return
    }

    if (expectsArray) {
      if (Array.isArray(node)) {
        for (const item of node) walk(item, idx + 1)
      }
      return
    }

    if (Array.isArray(node)) {
      for (const item of node) walk(item, idx + 1)
      return
    }

    walk(node, idx + 1)
  }

  walk(record, 0)
  return out
}

function sanitizeSamplePreview(raw: string, type: SampleValueType): string {
  const clipped = raw.slice(0, 120)
  if (type === "email") return "[redacted-email]"
  return redactPiiInText(clipped)
}

/**
 * Summarizes the field structure of a sample batch without storing raw unredacted PII.
 */
export function inspectSubmissionShape(records: Record<string, unknown>[]): SampleShapeSummary {
  const stats = new Map<
    string,
    {
      types: Set<SampleValueType>
      presentCount: number
      distinct: Set<string>
      previews: string[]
    }
  >()

  for (const record of records) {
    const perRecord = new Map<string, Array<{ type: SampleValueType; raw: string }>>()
    collectRecordPaths(record, "", 0, perRecord)
    for (const [path, entries] of perRecord.entries()) {
      const current = stats.get(path) ?? {
        types: new Set<SampleValueType>(),
        presentCount: 0,
        distinct: new Set<string>(),
        previews: [],
      }
      current.presentCount += 1
      for (const entry of entries) {
        current.types.add(entry.type)
        current.distinct.add(entry.raw.toLowerCase())
        if (current.previews.length < 3) {
          const safe = sanitizeSamplePreview(entry.raw, entry.type)
          if (!current.previews.includes(safe)) current.previews.push(safe)
        }
      }
      stats.set(path, current)
    }
  }

  const fields: SampleFieldSummary[] = [...stats.entries()]
    .map(([path, entry]) => {
      const valueType: SampleValueType =
        entry.types.size === 1 ? [...entry.types][0] : "mixed"
      return {
        path,
        valueType,
        presentCount: entry.presentCount,
        distinctCount: entry.distinct.size,
        sampleValues: entry.previews,
      }
    })
    .sort((a, b) => a.path.localeCompare(b.path))

  const idPriority = ["id", "externalId", "submissionId", "submissionNumber", "submission_id"]
  let detectedIdField: string | null = null
  for (const key of idPriority) {
    const found = fields.find((f) => f.path === key)
    if (found) {
      detectedIdField = found.path
      break
    }
  }
  if (!detectedIdField) {
    detectedIdField =
      fields.find((f) => /(?:^|\.)(?:external_?id|submission_?id|submission_?number)$/i.test(f.path))
        ?.path ?? null
  }

  const tsPriority = ["submittedAt", "submitted_at", "createdAt", "created_at", "timestamp"]
  let detectedTimestampField: string | null = null
  for (const key of tsPriority) {
    const found = fields.find((f) => f.path === key)
    if (found) {
      detectedTimestampField = found.path
      break
    }
  }
  if (!detectedTimestampField) {
    detectedTimestampField = fields.find((f) => f.valueType === "iso_date")?.path ?? null
  }

  return {
    sampleCount: records.length,
    detectedIdField,
    detectedTimestampField,
    fields,
  }
}

function guessRoleFromField(field: SampleFieldSummary): { role: TriageFieldRole; notes?: string } {
  const p = field.path.toLowerCase()

  if (
    p === "id" ||
    p === "externalid" ||
    p === "submissionid" ||
    p === "submission_id" ||
    p === "submissionnumber" ||
    p === "submittedat" ||
    p === "submitted_at" ||
    p === "createdat" ||
    p === "created_at" ||
    p === "updated_at" ||
    p === "updatedat" ||
    p === "timestamp" ||
    /(?:^|\.|_)(?:platform|avatar_url|image_id|approved|approved_by|approved_at|publish_date|archived_at|followers|popularity|views)$/.test(
      p,
    )
  ) {
    return { role: "ignore", notes: "Record envelope / metadata field" }
  }

  if (/(?:^|\.)status$/i.test(p)) {
    return { role: "status", notes: "Lifecycle status" }
  }

  if (/(?:host_?artist_?id|artist_?id|creator_?id|user_?id|account_?id|spotify_?id|isrc)/.test(p)) {
    return { role: "strong_id", notes: "Unique external identifier" }
  }

  if (/(?:submitter|manager|rep|representative|sender|applicant)/.test(p)) {
    return { role: "submitter", notes: "Submitter or representative identifier" }
  }

  if (field.valueType === "email") {
    return { role: "submitter", notes: "Contact email" }
  }

  if (
    /(?:^|\.)(?:tracks|track_links|songs|works|links|music_links|selected_track_link)$/.test(p) ||
    /(?:work|track|song|release|demo|submission|audio|video|piece).*(?:url|link)/.test(p)
  ) {
    return { role: "work_url", notes: "Submitted work link" }
  }
  if (/(?:work|track|song|release|demo|piece).*(?:title|name)/.test(p)) {
    return { role: "work_title", notes: "Submitted work title" }
  }

  if (
    /(?:profile|social|instagram|tiktok|spotify|soundcloud|youtube|bandcamp|website|handle)/.test(p) ||
    (field.valueType === "url" && /subject|artist|creator|profile/.test(p))
  ) {
    return { role: "profile_url", notes: "Subject profile or social link" }
  }

  if (field.valueType === "url") {
    return { role: "work_url", notes: "Submitted URL" }
  }

  if (/(?:artist|subject|creator|performer|band|name|stage_?name)/.test(p)) {
    return { role: "subject_name", notes: "Subject / artist name" }
  }

  if (/(?:note|bio|pitch|description|comment|message|genre|reason)/.test(p)) {
    return { role: "free_text", notes: "Descriptive text for copy-paste checks" }
  }

  return { role: "ignore" }
}

/**
 * Deterministic fallback schema inference + clarifying questions used when AI is disabled or unavailable.
 */
export function heuristicSchemaFromShape(
  shape: SampleShapeSummary,
  projectContext: string,
  existingRules?: Partial<TriageRules>,
): {
  summary: string
  ready: boolean
  idField: string | null
  timestampField: string | null
  fields: TriageFieldMapping[]
  rules: TriageRules
  clarifyingQuestions: TriageClarifyingQuestion[]
} {
  const fields: TriageFieldMapping[] = shape.fields.map((f) => {
    const guessed = guessRoleFromField(f)
    return {
      path: f.path,
      role: guessed.role,
      ...(guessed.notes ? { notes: guessed.notes } : {}),
    }
  })

  const hasSubmitter = fields.some((f) => f.role === "submitter")
  const hasWork = fields.some((f) => f.role === "work_url" || f.role === "work_title")
  const hasNameOnly =
    fields.some((f) => f.role === "subject_name") &&
    !fields.some((f) => f.role === "strong_id" || f.role === "profile_url")

  const clarifyingQuestions: TriageClarifyingQuestion[] = []
  if (hasWork) {
    clarifyingQuestions.push({
      id: "repeat_artist_new_work",
      question: "When the same artist submits a different track or work, should that be grouped for context rather than flagged as a duplicate collision?",
      whyItMatters: "Controls whether returning artists with new material appear in Related Groups or Collisions.",
      suggestedOptions: [
        "Yes — group new tracks as related, only collide on identical tracks",
        "No — flag any repeat submission from the same artist as a collision",
      ],
      answer: null,
    })
  }
  if (hasSubmitter) {
    clarifyingQuestions.push({
      id: "rep_multiple_artists",
      question: "Can a single submitter, label, or manager legitimately submit multiple distinct artists?",
      whyItMatters: "Prevents flagging artist representatives or labels as spam or duplicate artists.",
      suggestedOptions: [
        "Yes — reps can submit multiple distinct artists",
        "No — multiple artists from one submitter should be flagged",
      ],
      answer: null,
    })
  }
  if (hasNameOnly) {
    clarifyingQuestions.push({
      id: "name_only_matching",
      question: "Your sample has artist names without unique profile links or IDs. Should matching names alone still be surfaced for manual review?",
      whyItMatters: "Same-name matches are weak signals and produce false positives without profile links.",
      suggestedOptions: [
        "Yes — surface as low-confidence candidates",
        "No — only group when tracks or other fields also match",
      ],
      answer: null,
    })
  }

  const rules: TriageRules = {
    ...DEFAULT_TRIAGE_RULES,
    ...existingRules,
  }
  const lowerCtx = projectContext.toLowerCase()
  if (/manager|rep|representative|label/.test(lowerCtx) && /allow|normal|ok/.test(lowerCtx)) {
    rules.allowRepresentativeMultipleSubjects = true
  }

  const mappedCount = fields.filter((f) => f.role !== "ignore").length
  return {
    summary: `Detected ${shape.fields.length} field paths across ${shape.sampleCount} sample records (${mappedCount} mapped to triage roles).`,
    ready: mappedCount > 0,
    idField: shape.detectedIdField,
    timestampField: shape.detectedTimestampField,
    fields,
    rules,
    clarifyingQuestions: clarifyingQuestions.slice(0, 4),
  }
}

export function buildRedactedSamplePreview(
  records: Record<string, unknown>[],
  maxRecords = 8,
): Record<string, unknown>[] {
  function redactNode(node: unknown, depth: number): unknown {
    if (depth > MAX_TRAVERSE_DEPTH || node === null || node === undefined) return node
    if (typeof node === "string") {
      return EMAIL_VALUE_RE.test(node.trim())
        ? "[redacted-email]"
        : redactPiiInText(node.slice(0, 200))
    }
    if (typeof node === "number" || typeof node === "boolean") return node
    if (Array.isArray(node)) return node.slice(0, 5).map((item) => redactNode(item, depth + 1))
    if (isPlainRecord(node)) {
      const out: Record<string, unknown> = {}
      for (const [k, v] of Object.entries(node).slice(0, 25)) {
        out[k] = redactNode(v, depth + 1)
      }
      return out
    }
    return null
  }

  return records.slice(0, maxRecords).map((rec) => redactNode(rec, 0) as Record<string, unknown>)
}
