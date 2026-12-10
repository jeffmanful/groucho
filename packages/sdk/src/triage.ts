import type { components } from "./generated/openapi.js"

export type TriageFieldRole = components["schemas"]["TriageFieldMapping"]["role"]
export type TriageFieldMapping = components["schemas"]["TriageFieldMapping"]
export type TriageClarifyingQuestion = components["schemas"]["TriageClarifyingQuestion"]
export type TriageRules = components["schemas"]["TriageRules"]
export type SubmissionTriageConfig = components["schemas"]["SubmissionTriageConfig"]
export type SubmissionTriageConfigPatch = components["schemas"]["SubmissionTriageConfigPatch"]
export type TriageCategory = components["schemas"]["TriageFinding"]["category"]
export type TriageConfidence = components["schemas"]["TriageFinding"]["confidence"]
export type TriageSubmissionRef = NonNullable<components["schemas"]["TriageFinding"]["submissions"]>[number]
export type TriageEvidence = components["schemas"]["TriageFinding"]["evidence"][number]
export type TriageFinding = components["schemas"]["TriageFinding"]
export type TriageFlag = NonNullable<components["schemas"]["TriageAction"]["flag"]>
export type TriageActionType = components["schemas"]["TriageAction"]["actionType"]
export type TriageAction = components["schemas"]["TriageAction"]
export type TriageSubmissionNote = components["schemas"]["TriageSubmissionNote"]
export type TriageSubmissionStatus = components["schemas"]["TriageSubmissionStatus"]
export type TriageCleanedQueueEntry = components["schemas"]["TriageCleanedQueueEntry"]
export type TriageCleanedQueue = components["schemas"]["TriageCleanedQueue"]
export type TriageDismissal = components["schemas"]["TriageDismissal"]
export type CreateTriageDismissalInput = components["schemas"]["CreateTriageDismissalRequest"]
export type CreateTriageActionInput = components["schemas"]["CreateTriageActionRequest"]
export type UpdateTriageActionInput = components["schemas"]["UpdateTriageActionRequest"]

export type DiscoverTriageInput = {
  sampleSubmissions: Array<Record<string, unknown>>
  projectContext?: string
  answers?: Array<{ questionId: string; answer: string }>
}

export type DiscoverTriageResponse = components["schemas"]["DiscoverTriageSchemaResponse"]

export type AnalyzeTriageInput = {
  submissions: Array<Record<string, unknown>>
  autoDiscover?: boolean
  projectContext?: string
  saveRun?: boolean
  useAi?: boolean
  includeCleanedRecords?: boolean
}

export type SubmissionTriageResult = Omit<
  components["schemas"]["SubmissionTriageResult"],
  "cleanedRecords"
> & {
  cleanedRecords?: Array<Record<string, unknown>>
}

export type TriageRunSummary = Omit<components["schemas"]["TriageRunSummary"], "result"> & {
  result: SubmissionTriageResult
}

export type TriageRunsResponse = {
  latest: TriageRunSummary | null
  runs: TriageRunSummary[]
  actions: TriageAction[]
  submissionStatuses: Record<string, TriageSubmissionStatus>
}

export type TriageActionsResponse = {
  actions: TriageAction[]
  submissionStatuses: Record<string, TriageSubmissionStatus>
}

export type TriageActionMutationResponse = {
  action: TriageAction
  submissionStatuses: Record<string, TriageSubmissionStatus>
}

export const DEFAULT_TRIAGE_HASH_FIELDS = [
  "email",
  "submitterEmail",
  "submitter_email",
  "contactEmail",
  "contact_email",
  "phone",
  "phone_number",
] as const

const COMMON_ID_KEYS = ["id", "externalId", "submissionId", "submissionNumber", "submission_id"] as const

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value)
}

function readStringAtPath(record: Record<string, unknown>, dotPath: string): string | null {
  const parts = dotPath.split(".").filter(Boolean)
  let current: unknown = record
  for (const part of parts) {
    if (!isPlainRecord(current)) return null
    current = current[part]
  }
  if (typeof current === "string" && current.trim()) return current.trim()
  if (typeof current === "number" && Number.isFinite(current)) return String(current)
  return null
}

function resolveRowId<T extends Record<string, unknown>>(
  row: T,
  index: number,
  options?: { getId?: (row: T, index: number) => string; idField?: string | null },
): string {
  if (options?.getId) {
    const custom = String(options.getId(row, index)).trim()
    if (custom) return custom
  }
  if (options?.idField) {
    const fromField = readStringAtPath(row, options.idField)
    if (fromField) return fromField
  }
  for (const key of COMMON_ID_KEYS) {
    const found = readStringAtPath(row, key)
    if (found) return found
  }
  return `row-${index + 1}`
}

async function hashNormalizedPii(value: string, salt?: string): Promise<string> {
  const canonical = `${salt ?? ""}:${value.trim().toLowerCase()}`
  const subtle = globalThis.crypto?.subtle
  if (subtle && typeof TextEncoder !== "undefined") {
    const encoded = new TextEncoder().encode(canonical)
    const digest = await subtle.digest("SHA-256", encoded)
    const bytes = new Uint8Array(digest)
    let hex = ""
    for (let i = 0; i < 8; i++) {
      hex += bytes[i].toString(16).padStart(2, "0")
    }
    return `hashed:${hex}`
  }

  // Deterministic 64-bit FNV-1a fallback when WebCrypto SubtleCrypto is unavailable.
  let h1 = 0x811c9dc5
  let h2 = 0x811c9dc5
  for (let i = 0; i < canonical.length; i++) {
    const code = canonical.charCodeAt(i)
    h1 ^= code
    h1 = Math.imul(h1, 0x01000193)
    h2 ^= code ^ (i & 0xff)
    h2 = Math.imul(h2, 0x01000193)
  }
  const part1 = (h1 >>> 0).toString(16).padStart(8, "0")
  const part2 = (h2 >>> 0).toString(16).padStart(8, "0")
  return `hashed:${part1}${part2}`
}

function setNestedValue(
  target: Record<string, unknown>,
  dotPath: string,
  transform: (current: unknown) => unknown | Promise<unknown>,
): void | Promise<void> {
  const parts = dotPath.split(".").filter(Boolean)
  if (parts.length === 0) return

  function cloneAndUpdate(node: unknown, idx: number): unknown | Promise<unknown> {
    if (!isPlainRecord(node)) return node
    const key = parts[idx]
    if (!(key in node)) return node
    if (idx === parts.length - 1) {
      const nextVal = transform(node[key])
      if (nextVal instanceof Promise) {
        return nextVal.then((resolved) => ({ ...node, [key]: resolved }))
      }
      return { ...node, [key]: nextVal }
    }
    const childResult = cloneAndUpdate(node[key], idx + 1)
    if (childResult instanceof Promise) {
      return childResult.then((resolved) => ({ ...node, [key]: resolved }))
    }
    return { ...node, [key]: childResult }
  }

  const res = cloneAndUpdate(target, 0)
  if (res instanceof Promise) {
    return res.then((updated) => {
      if (isPlainRecord(updated)) {
        Object.assign(target, updated)
      }
    })
  }
  if (isPlainRecord(res)) {
    Object.assign(target, res)
  }
}

function deleteNestedKey(target: Record<string, unknown>, dotPath: string): void {
  const parts = dotPath.split(".").filter(Boolean)
  if (parts.length === 0) return
  if (parts.length === 1) {
    delete target[parts[0]]
    return
  }
  let current: unknown = target
  for (let i = 0; i < parts.length - 1; i++) {
    if (!isPlainRecord(current)) return
    const next = current[parts[i]]
    if (!isPlainRecord(next)) return
    current[parts[i]] = { ...next }
    current = current[parts[i]]
  }
  if (isPlainRecord(current)) {
    delete current[parts[parts.length - 1]]
  }
}

export type PrepareSubmissionsOptions = {
  /** Fields to one-way hash before sending to Groucho. Defaults to common email/phone keys. */
  hashFields?: readonly string[]
  /** Fields to strip completely before sending to Groucho. */
  omitFields?: readonly string[]
  /** Optional per-organisation/project salt mixed into the hash. */
  salt?: string
}

/**
 * Prepares host submission records for Groucho triage by cloning rows, removing omitted fields,
 * and replacing sensitive PII fields (e.g. `email`) with deterministic one-way tokens so the
 * host retains full access to real emails while Groucho never sees or stores them.
 */
export async function prepareSubmissionsForTriage<T extends Record<string, unknown>>(
  rows: readonly T[],
  options: PrepareSubmissionsOptions = {},
): Promise<Array<Record<string, unknown>>> {
  const hashFields = options.hashFields ?? DEFAULT_TRIAGE_HASH_FIELDS
  const omitFields = options.omitFields ?? []

  return Promise.all(
    rows.map(async (row) => {
      const clone: Record<string, unknown> = { ...row }
      for (const path of omitFields) {
        deleteNestedKey(clone, path)
      }
      for (const path of hashFields) {
        await setNestedValue(clone, path, async (value) => {
          if (typeof value !== "string") return value
          const trimmed = value.trim()
          if (!trimmed || trimmed.startsWith("hashed:")) return value
          return hashNormalizedPii(trimmed, options.salt)
        })
      }
      return clone
    }),
  )
}

function ensureStatus(
  map: Record<string, TriageSubmissionStatus>,
  submissionId: string,
): TriageSubmissionStatus {
  if (!map[submissionId]) {
    map[submissionId] = {
      submissionId,
      state: "noted",
      squashedInto: null,
      squashedSubmissionIds: [],
      flags: [],
      notes: [],
      actionIds: [],
    }
  }
  return map[submissionId]
}

/**
 * Reduces saved triage actions into per-submission status objects.
 */
export function computeTriageStatuses(
  actions: readonly TriageAction[],
): Record<string, TriageSubmissionStatus> {
  const map: Record<string, TriageSubmissionStatus> = {}
  const chronological = [...actions].sort(
    (a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt),
  )

  for (const action of chronological) {
    if (action.actionType === "squash" && action.primarySubmissionId) {
      const primary = ensureStatus(map, action.primarySubmissionId)
      primary.state = "kept"
      primary.squashedInto = null
      if (!primary.actionIds.includes(action.id)) primary.actionIds.push(action.id)
      if (action.flag && !primary.flags.includes(action.flag)) {
        primary.flags.push(action.flag)
      }
      if (action.note) {
        primary.notes.push({
          actionId: action.id,
          note: action.note,
          actorId: action.actorId ?? null,
          createdAt: action.createdAt,
        })
      }

      for (const targetId of action.targetSubmissionIds) {
        if (targetId === action.primarySubmissionId) continue
        if (!primary.squashedSubmissionIds.includes(targetId)) {
          primary.squashedSubmissionIds.push(targetId)
        }
        const child = ensureStatus(map, targetId)
        child.state = "squashed"
        child.squashedInto = action.primarySubmissionId
        if (!child.actionIds.includes(action.id)) child.actionIds.push(action.id)
        if (action.flag && !child.flags.includes(action.flag)) {
          child.flags.push(action.flag)
        }
        if (action.note) {
          child.notes.push({
            actionId: action.id,
            note: action.note,
            actorId: action.actorId ?? null,
            createdAt: action.createdAt,
          })
        }
      }
      continue
    }

    for (const targetId of action.targetSubmissionIds) {
      const entry = ensureStatus(map, targetId)
      if (!entry.actionIds.includes(action.id)) entry.actionIds.push(action.id)
      if (action.flag && !entry.flags.includes(action.flag)) {
        entry.flags.push(action.flag)
      }
      if (action.note) {
        entry.notes.push({
          actionId: action.id,
          note: action.note,
          actorId: action.actorId ?? null,
          createdAt: action.createdAt,
        })
      }
      if (action.actionType === "flag" && entry.state === "noted") {
        entry.state = "flagged"
      }
    }
  }

  return map
}

export type AppliedTriageRow<T extends Record<string, unknown>> = {
  id: string
  row: T
  state: "clean" | "kept" | "squashed" | "flagged" | "noted"
  squashedInto: string | null
  squashedCount: number
  squashedSubmissionIds: string[]
  /** Original host rows squashed into this kept entry (preserves host fields like email). */
  squashedRows: T[]
  flags: TriageFlag[]
  notes: TriageSubmissionNote[]
  status: TriageSubmissionStatus | null
}

export type AppliedTriageQueue<T extends Record<string, unknown>> = {
  visibleRows: Array<AppliedTriageRow<T>>
  hiddenRows: Array<AppliedTriageRow<T>>
  byId: Record<string, AppliedTriageRow<T>>
  counts: {
    total: number
    visible: number
    squashed: number
    flagged: number
    noted: number
  }
}

/**
 * Joins Groucho's triage state (`statuses`, `actions`, or a `result`) back onto the host app's
 * full submission rows so the host keeps all original fields (like `email`, avatars, and tracks)
 * while filtering out squashed duplicates and exposing `flags`, `notes`, and `squashedRows`.
 */
export function applyTriageToSubmissions<T extends Record<string, unknown>>(
  rows: readonly T[],
  state: {
    statuses?: Record<string, TriageSubmissionStatus> | null
    actions?: readonly TriageAction[] | null
    result?: SubmissionTriageResult | null
  },
  options?: {
    getId?: (row: T, index: number) => string
    idField?: string | null
  },
): AppliedTriageQueue<T> {
  const statuses: Record<string, TriageSubmissionStatus> = state.statuses
    ? state.statuses
    : state.actions
      ? computeTriageStatuses(state.actions)
      : state.result?.submissionStatuses ?? {}

  const rowById = new Map<string, T>()
  const entries = rows.map((row, idx) => {
    const id = resolveRowId(row, idx, options)
    rowById.set(id, row)
    return { id, row }
  })

  const visibleRows: Array<AppliedTriageRow<T>> = []
  const hiddenRows: Array<AppliedTriageRow<T>> = []
  const byId: Record<string, AppliedTriageRow<T>> = {}

  let flagged = 0
  let noted = 0

  for (const { id, row } of entries) {
    const status = statuses[id] ?? null
    const rowState: AppliedTriageRow<T>["state"] = status ? status.state : "clean"
    const squashedIds = status?.squashedSubmissionIds ?? []
    const squashedRows = squashedIds
      .map((childId) => rowById.get(childId))
      .filter((r): r is T => Boolean(r))
    const flags = status?.flags ?? []
    const notes = status?.notes ?? []

    if (flags.length > 0 && rowState !== "squashed") flagged += 1
    if (notes.length > 0 && rowState !== "squashed") noted += 1

    const applied: AppliedTriageRow<T> = {
      id,
      row,
      state: rowState,
      squashedInto: status?.squashedInto ?? null,
      squashedCount: squashedIds.length,
      squashedSubmissionIds: squashedIds,
      squashedRows,
      flags,
      notes,
      status,
    }

    byId[id] = applied
    if (rowState === "squashed") {
      hiddenRows.push(applied)
    } else {
      visibleRows.push(applied)
    }
  }

  return {
    visibleRows,
    hiddenRows,
    byId,
    counts: {
      total: rows.length,
      visible: visibleRows.length,
      squashed: hiddenRows.length,
      flagged,
      noted,
    },
  }
}

function isFindingResolvedByActions(
  finding: TriageFinding,
  actions: readonly TriageAction[],
): boolean {
  for (const action of actions) {
    if (action.actionType !== "squash" && action.actionType !== "flag") continue
    if (action.fingerprint && action.fingerprint === finding.fingerprint) {
      return true
    }
    if (
      action.actionType === "squash" &&
      finding.submissionIds.length > 0 &&
      finding.submissionIds.every((id) => action.targetSubmissionIds.includes(id))
    ) {
      return true
    }
  }
  return false
}

/**
 * Filters a `SubmissionTriageResult`'s finding lists against the current `actions` and any
 * client-side `dismissedFingerprints` so dashboards immediately hide resolved cards.
 */
export function filterActiveTriageFindings(
  result: SubmissionTriageResult | null | undefined,
  actions: readonly TriageAction[],
  dismissedFingerprints?: ReadonlySet<string>,
): {
  collisions: TriageFinding[]
  groups: TriageFinding[]
  possibleSpam: TriageFinding[]
} {
  if (!result) {
    return { collisions: [], groups: [], possibleSpam: [] }
  }
  const keep = (finding: TriageFinding) =>
    !dismissedFingerprints?.has(finding.fingerprint) &&
    !isFindingResolvedByActions(finding, actions)

  return {
    collisions: result.collisions.filter(keep),
    groups: result.groups.filter(keep),
    possibleSpam: result.possibleSpam.filter(keep),
  }
}
