export const MAX_BATCH_SIZE = 2000
export const MAX_SAMPLE_SIZE = 50
export const MAX_AI_CLUSTERS = 40
export const MAX_CLUSTER_FANOUT = 100

export const TRIAGE_FIELD_ROLES = [
  "strong_id",
  "profile_url",
  "work_url",
  "work_title",
  "subject_name",
  "submitter",
  "free_text",
  "status",
  "ignore",
] as const

export type TriageFieldRole = (typeof TRIAGE_FIELD_ROLES)[number]

export const TRIAGE_CATEGORIES = [
  "collision",
  "group",
  "possible_spam",
] as const

export type TriageCategory = (typeof TRIAGE_CATEGORIES)[number]

export type TriageConfidence = "high" | "medium" | "low"

export const TRIAGE_ACTION_TYPES = ["squash", "flag", "note"] as const
export type TriageActionType = (typeof TRIAGE_ACTION_TYPES)[number]

export const TRIAGE_FLAGS = [
  "spam",
  "suspicious",
  "duplicate",
  "needs_review",
] as const
export type TriageFlag = (typeof TRIAGE_FLAGS)[number]

export type TriageFieldMapping = {
  path: string
  role: TriageFieldRole
  label?: string
  notes?: string
}

export type TriageClarifyingQuestion = {
  id: string
  question: string
  whyItMatters: string
  suggestedOptions: string[]
  answer: string | null
}

export type TriageRules = {
  allowRepeatSubjectWithNewWork: boolean
  allowRepresentativeMultipleSubjects: boolean
  burstWindowMinutes: number
  burstThreshold: number
  spamHints: string[]
  collisionHints: string[]
  groupHints: string[]
}

export const DEFAULT_TRIAGE_RULES: TriageRules = {
  allowRepeatSubjectWithNewWork: true,
  allowRepresentativeMultipleSubjects: true,
  burstWindowMinutes: 10,
  burstThreshold: 3,
  spamHints: [],
  collisionHints: [],
  groupHints: [],
}

export type SampleValueType =
  | "string"
  | "number"
  | "boolean"
  | "url"
  | "email"
  | "iso_date"
  | "mixed"

export type SampleFieldSummary = {
  path: string
  valueType: SampleValueType
  presentCount: number
  distinctCount: number
  sampleValues: string[]
}

export type SampleShapeSummary = {
  sampleCount: number
  detectedIdField: string | null
  detectedTimestampField: string | null
  fields: SampleFieldSummary[]
}

export type SubmissionTriageConfig = {
  id?: string
  organisationId: string
  projectId: string
  revision: number
  status: "draft" | "ready"
  projectContext: string
  idField: string | null
  timestampField: string | null
  fields: TriageFieldMapping[]
  clarifyingQuestions: TriageClarifyingQuestion[]
  rules: TriageRules
  sampleShape: SampleShapeSummary | null
  updatedBy: string | null
  createdAt?: string
  updatedAt?: string
}

export type TriageSubmissionInput = {
  id: string
  submittedAt: string | null
  data: Record<string, unknown>
}

export type TriageEvidence = {
  kind:
    | "shared_strong_id"
    | "shared_profile_url"
    | "shared_work_url"
    | "shared_subject_name"
    | "shared_work_title"
    | "shared_submitter"
    | "rapid_burst"
    | "identical_content"
    | "mass_shared_value"
    | "conflicting_identities"
  fieldPath: string
  value: string
  submissionIds: string[]
}

export type TriageSubmissionRef = {
  id: string
  label: string
  submittedAt: string | null
}

export type TriageFinding = {
  id: string
  fingerprint: string
  category: TriageCategory
  confidence: TriageConfidence
  title: string
  reasoning: string
  recommendedAction: string
  submissionIds: string[]
  submissions?: TriageSubmissionRef[]
  evidence: TriageEvidence[]
  repeatedWorks: string[]
  newWorks: string[]
}

export type TriageDismissal = {
  id: string
  organisationId: string
  projectId: string
  fingerprint: string
  category: TriageCategory
  submissionIds: string[]
  evidenceSignature: string | null
  reason: string | null
  actorId: string | null
  createdAt: string
}

export type SuppressedTriageFinding = {
  fingerprint: string
  category: TriageCategory
  submissionIds: string[]
  dismissalId: string
  dismissedReason: string | null
}

export type TriageAction = {
  id: string
  organisationId: string
  projectId: string
  fingerprint: string | null
  findingCategory: TriageCategory | null
  actionType: TriageActionType
  primarySubmissionId: string | null
  targetSubmissionIds: string[]
  squashedSubmissionIds: string[]
  flag: TriageFlag | null
  note: string | null
  actorId: string | null
  createdAt: string
  updatedAt: string
}

export type TriageSubmissionNote = {
  actionId: string
  note: string
  actorId: string | null
  createdAt: string
}

export type TriageSubmissionStatus = {
  submissionId: string
  state: "kept" | "squashed" | "flagged" | "noted"
  squashedInto: string | null
  squashedSubmissionIds: string[]
  flags: TriageFlag[]
  notes: TriageSubmissionNote[]
  actionIds: string[]
}

export type ResolvedTriageFinding = {
  fingerprint: string
  category: TriageCategory
  submissionIds: string[]
  actionId: string
  actionType: TriageActionType
  primarySubmissionId: string | null
  flag: TriageFlag | null
  note: string | null
}

export type TriageResultSummary = {
  totalSubmissions: number
  candidateClusters: number
  collisionCount: number
  groupCount: number
  possibleSpamCount: number
  suppressedCount: number
  resolvedCount: number
  squashedSubmissionsCount: number
  flaggedSubmissionsCount: number
  aiDegraded: boolean
}

export type TriageCleanedQueueEntry = {
  id: string
  label: string
  submittedAt: string | null
  state: "clean" | "kept" | "flagged" | "noted"
  squashedCount: number
  squashedSubmissionIds: string[]
  flags: TriageFlag[]
  notes: TriageSubmissionNote[]
}

export type TriageCleanedQueue = {
  originalCount: number
  keptCount: number
  squashedCount: number
  flaggedCount: number
  keptIds: string[]
  hiddenIds: string[]
  entries: TriageCleanedQueueEntry[]
}

export type SubmissionTriageResult = {
  runId: string | null
  configRevision: number
  generatedAt: string
  summary: TriageResultSummary
  collisions: TriageFinding[]
  groups: TriageFinding[]
  possibleSpam: TriageFinding[]
  suppressedFindings: SuppressedTriageFinding[]
  resolvedFindings: ResolvedTriageFinding[]
  appliedActions: TriageAction[]
  submissionStatuses: Record<string, TriageSubmissionStatus>
  submissionLabels?: Record<string, string>
  cleanedQueue?: TriageCleanedQueue
}

export type TriageRunSummary = {
  id: string
  configRevision: number
  submissionCount: number
  summary: TriageResultSummary
  result: SubmissionTriageResult
  createdBy: string | null
  createdAt: string
}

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
  if (typeof current === "string" && current.trim()) return current.trim().slice(0, 128)
  if (typeof current === "number" && Number.isFinite(current)) return String(current)
  return null
}

const COMMON_ID_KEYS = ["id", "externalId", "submissionId", "submissionNumber", "submission_id"]
const COMMON_TIMESTAMP_KEYS = ["submittedAt", "submitted_at", "createdAt", "created_at", "timestamp"]

export function parseSubmissionBatch(
  raw: unknown,
  opts?: {
    idField?: string | null
    timestampField?: string | null
    maxItems?: number
    allowSyntheticIds?: boolean
  },
): { ok: true; submissions: TriageSubmissionInput[] } | { ok: false; error: string } {
  if (!Array.isArray(raw) || raw.length === 0) {
    return { ok: false, error: "submissions must be a non-empty array of objects." }
  }
  const maxItems = opts?.maxItems ?? MAX_BATCH_SIZE
  if (raw.length > maxItems) {
    return { ok: false, error: `submissions cannot exceed ${maxItems} items per request.` }
  }

  const seenIds = new Set<string>()
  const submissions: TriageSubmissionInput[] = []

  for (let i = 0; i < raw.length; i++) {
    const item = raw[i]
    if (!isPlainRecord(item)) {
      return { ok: false, error: `Submission at index ${i} must be a JSON object.` }
    }

    const isEnvelope =
      typeof item.id === "string" &&
      isPlainRecord(item.data) &&
      Object.keys(item).every((k) => k === "id" || k === "submittedAt" || k === "data")

    const data = isEnvelope ? (item.data as Record<string, unknown>) : item
    let id: string | null = isEnvelope ? (item.id as string).trim().slice(0, 128) : null

    if (!id && opts?.idField) {
      id = readStringAtPath(data, opts.idField)
    }
    if (!id) {
      for (const candidateKey of COMMON_ID_KEYS) {
        id = readStringAtPath(data, candidateKey)
        if (id) break
      }
    }
    if (!id && opts?.allowSyntheticIds) {
      id = `sample-${i + 1}`
    }
    if (!id) {
      return {
        ok: false,
        error: `Submission at index ${i} is missing an identifier (set idField or provide id/externalId).`,
      }
    }
    if (seenIds.has(id)) {
      return { ok: false, error: `Duplicate submission id in batch: ${id}` }
    }
    seenIds.add(id)

    let submittedAt: string | null =
      isEnvelope && typeof item.submittedAt === "string" && item.submittedAt.trim()
        ? item.submittedAt.trim()
        : null
    if (!submittedAt && opts?.timestampField) {
      submittedAt = readStringAtPath(data, opts.timestampField)
    }
    if (!submittedAt) {
      for (const tsKey of COMMON_TIMESTAMP_KEYS) {
        submittedAt = readStringAtPath(data, tsKey)
        if (submittedAt) break
      }
    }
    if (submittedAt && !Number.isFinite(Date.parse(submittedAt))) {
      submittedAt = null
    }

    submissions.push({ id, submittedAt, data })
  }

  return { ok: true, submissions }
}

export function normalizeTriageRules(raw: unknown): TriageRules {
  if (!isPlainRecord(raw)) return { ...DEFAULT_TRIAGE_RULES }
  const strList = (val: unknown): string[] =>
    Array.isArray(val)
      ? val
          .filter((item): item is string => typeof item === "string" && item.trim().length > 0)
          .map((item) => item.trim().slice(0, 240))
          .slice(0, 12)
      : []

  const burstWindow =
    typeof raw.burstWindowMinutes === "number" && Number.isFinite(raw.burstWindowMinutes)
      ? Math.max(1, Math.min(1440, Math.trunc(raw.burstWindowMinutes)))
      : DEFAULT_TRIAGE_RULES.burstWindowMinutes

  const burstThreshold =
    typeof raw.burstThreshold === "number" && Number.isFinite(raw.burstThreshold)
      ? Math.max(2, Math.min(50, Math.trunc(raw.burstThreshold)))
      : DEFAULT_TRIAGE_RULES.burstThreshold

  return {
    allowRepeatSubjectWithNewWork:
      typeof raw.allowRepeatSubjectWithNewWork === "boolean"
        ? raw.allowRepeatSubjectWithNewWork
        : DEFAULT_TRIAGE_RULES.allowRepeatSubjectWithNewWork,
    allowRepresentativeMultipleSubjects:
      typeof raw.allowRepresentativeMultipleSubjects === "boolean"
        ? raw.allowRepresentativeMultipleSubjects
        : DEFAULT_TRIAGE_RULES.allowRepresentativeMultipleSubjects,
    burstWindowMinutes: burstWindow,
    burstThreshold,
    spamHints: strList(raw.spamHints),
    collisionHints: strList(raw.collisionHints),
    groupHints: strList(raw.groupHints),
  }
}

export type TriageConfigPatchInput = {
  status?: "draft" | "ready"
  projectContext?: string
  idField?: string | null
  timestampField?: string | null
  fields?: TriageFieldMapping[]
  clarifyingQuestions?: TriageClarifyingQuestion[]
  rules?: TriageRules
}

export function parseTriageConfigPatch(
  raw: unknown,
): { ok: true; value: TriageConfigPatchInput } | { ok: false; error: string } {
  if (!isPlainRecord(raw)) {
    return { ok: false, error: "Request body must be a JSON object." }
  }
  const out: TriageConfigPatchInput = {}

  if (raw.status !== undefined) {
    if (raw.status !== "draft" && raw.status !== "ready") {
      return { ok: false, error: "status must be 'draft' or 'ready'." }
    }
    out.status = raw.status
  }

  if (raw.projectContext !== undefined) {
    if (typeof raw.projectContext !== "string" || raw.projectContext.length > 4000) {
      return { ok: false, error: "projectContext must be a string up to 4000 characters." }
    }
    out.projectContext = raw.projectContext.trim()
  }

  if (raw.idField !== undefined) {
    if (raw.idField !== null && (typeof raw.idField !== "string" || raw.idField.length > 160)) {
      return { ok: false, error: "idField must be null or a string up to 160 characters." }
    }
    out.idField = raw.idField ? raw.idField.trim() || null : null
  }

  if (raw.timestampField !== undefined) {
    if (
      raw.timestampField !== null &&
      (typeof raw.timestampField !== "string" || raw.timestampField.length > 160)
    ) {
      return { ok: false, error: "timestampField must be null or a string up to 160 characters." }
    }
    out.timestampField = raw.timestampField ? raw.timestampField.trim() || null : null
  }

  if (raw.fields !== undefined) {
    if (!Array.isArray(raw.fields) || raw.fields.length > 200) {
      return { ok: false, error: "fields must be an array of up to 200 mappings." }
    }
    const fields: TriageFieldMapping[] = []
    const seenPaths = new Set<string>()
    for (const item of raw.fields) {
      if (!isPlainRecord(item) || typeof item.path !== "string" || !item.path.trim()) {
        return { ok: false, error: "Each field mapping must include a non-empty path." }
      }
      const path = item.path.trim().slice(0, 160)
      if (seenPaths.has(path)) continue
      seenPaths.add(path)
      const role = item.role
      if (typeof role !== "string" || !(TRIAGE_FIELD_ROLES as readonly string[]).includes(role)) {
        return { ok: false, error: `Invalid field role for ${path}.` }
      }
      fields.push({
        path,
        role: role as TriageFieldRole,
        ...(typeof item.label === "string" && item.label.trim()
          ? { label: item.label.trim().slice(0, 80) }
          : {}),
        ...(typeof item.notes === "string" && item.notes.trim()
          ? { notes: item.notes.trim().slice(0, 240) }
          : {}),
      })
    }
    out.fields = fields
  }

  if (raw.clarifyingQuestions !== undefined) {
    if (!Array.isArray(raw.clarifyingQuestions) || raw.clarifyingQuestions.length > 12) {
      return { ok: false, error: "clarifyingQuestions must be an array of up to 12 items." }
    }
    const questions: TriageClarifyingQuestion[] = []
    for (const item of raw.clarifyingQuestions) {
      if (
        !isPlainRecord(item) ||
        typeof item.id !== "string" ||
        !item.id.trim() ||
        typeof item.question !== "string" ||
        !item.question.trim()
      ) {
        return { ok: false, error: "Each clarifying question must include id and question." }
      }
      questions.push({
        id: item.id.trim().slice(0, 80),
        question: item.question.trim().slice(0, 400),
        whyItMatters:
          typeof item.whyItMatters === "string" ? item.whyItMatters.trim().slice(0, 400) : "",
        suggestedOptions: Array.isArray(item.suggestedOptions)
          ? item.suggestedOptions
              .filter((o): o is string => typeof o === "string" && o.trim().length > 0)
              .map((o) => o.trim().slice(0, 120))
              .slice(0, 6)
          : [],
        answer:
          typeof item.answer === "string" && item.answer.trim()
            ? item.answer.trim().slice(0, 1000)
            : null,
      })
    }
    out.clarifyingQuestions = questions
  }

  if (raw.rules !== undefined) {
    if (!isPlainRecord(raw.rules)) {
      return { ok: false, error: "rules must be an object." }
    }
    out.rules = normalizeTriageRules(raw.rules)
  }

  return { ok: true, value: out }
}

export type TriageActionInput = {
  fingerprint: string | null
  findingCategory: TriageCategory | null
  actionType: TriageActionType
  primarySubmissionId: string | null
  targetSubmissionIds: string[]
  flag: TriageFlag | null
  note: string | null
  actorId: string | null
}

export function parseTriageActionInput(
  raw: unknown,
): { ok: true; value: TriageActionInput } | { ok: false; error: string } {
  if (!isPlainRecord(raw)) {
    return { ok: false, error: "Request body must be a JSON object." }
  }

  const actionType = raw.actionType
  if (
    typeof actionType !== "string" ||
    !(TRIAGE_ACTION_TYPES as readonly string[]).includes(actionType)
  ) {
    return { ok: false, error: "actionType must be squash, flag, or note." }
  }

  if (
    !Array.isArray(raw.targetSubmissionIds) ||
    raw.targetSubmissionIds.length === 0 ||
    raw.targetSubmissionIds.length > MAX_BATCH_SIZE
  ) {
    return {
      ok: false,
      error: `targetSubmissionIds must contain between 1 and ${MAX_BATCH_SIZE} IDs.`,
    }
  }

  const targetSubmissionIds = [
    ...new Set(
      raw.targetSubmissionIds
        .filter((id): id is string => typeof id === "string" && id.trim().length > 0)
        .map((id) => id.trim().slice(0, 128)),
    ),
  ]
  if (targetSubmissionIds.length === 0) {
    return { ok: false, error: "targetSubmissionIds must contain valid string IDs." }
  }

  let primarySubmissionId: string | null = null
  if (raw.primarySubmissionId !== undefined && raw.primarySubmissionId !== null) {
    if (
      typeof raw.primarySubmissionId !== "string" ||
      !raw.primarySubmissionId.trim() ||
      raw.primarySubmissionId.length > 128
    ) {
      return {
        ok: false,
        error: "primarySubmissionId must be null or a non-empty string up to 128 characters.",
      }
    }
    primarySubmissionId = raw.primarySubmissionId.trim()
  }

  if (actionType === "squash") {
    if (targetSubmissionIds.length < 2) {
      return { ok: false, error: "Squash requires at least 2 target submission IDs." }
    }
    if (!primarySubmissionId || !targetSubmissionIds.includes(primarySubmissionId)) {
      return {
        ok: false,
        error: "primarySubmissionId must be one of targetSubmissionIds when squashing.",
      }
    }
  } else {
    primarySubmissionId = null
  }

  let flag: TriageFlag | null = null
  if (raw.flag !== undefined && raw.flag !== null && raw.flag !== "") {
    if (
      typeof raw.flag !== "string" ||
      !(TRIAGE_FLAGS as readonly string[]).includes(raw.flag)
    ) {
      return {
        ok: false,
        error: "flag must be spam, suspicious, duplicate, or needs_review.",
      }
    }
    flag = raw.flag as TriageFlag
  }
  if (actionType === "flag" && !flag) {
    return { ok: false, error: "flag is required when actionType is 'flag'." }
  }

  let note: string | null = null
  if (raw.note !== undefined && raw.note !== null) {
    if (typeof raw.note !== "string" || raw.note.length > 2000) {
      return { ok: false, error: "note must be a string up to 2000 characters." }
    }
    note = raw.note.trim() || null
  }
  if (actionType === "note" && !note) {
    return { ok: false, error: "note is required when actionType is 'note'." }
  }

  let findingCategory: TriageCategory | null = null
  if (raw.findingCategory !== undefined && raw.findingCategory !== null) {
    if (
      typeof raw.findingCategory !== "string" ||
      !(TRIAGE_CATEGORIES as readonly string[]).includes(raw.findingCategory)
    ) {
      return {
        ok: false,
        error: "findingCategory must be collision, group, or possible_spam.",
      }
    }
    findingCategory = raw.findingCategory as TriageCategory
  }

  const fingerprint =
    typeof raw.fingerprint === "string" && raw.fingerprint.trim()
      ? raw.fingerprint.trim().slice(0, 128)
      : null

  let actorId: string | null = null
  if (raw.actorId !== undefined && raw.actorId !== null) {
    if (typeof raw.actorId !== "string" || raw.actorId.length > 128) {
      return { ok: false, error: "actorId must be a string up to 128 characters." }
    }
    actorId = raw.actorId.trim() || null
  }

  return {
    ok: true,
    value: {
      fingerprint,
      findingCategory,
      actionType: actionType as TriageActionType,
      primarySubmissionId,
      targetSubmissionIds,
      flag,
      note,
      actorId,
    },
  }
}

export type TriageActionPatchInput = {
  primarySubmissionId?: string
  flag?: TriageFlag | null
  note?: string | null
}

export function parseTriageActionPatch(
  raw: unknown,
): { ok: true; value: TriageActionPatchInput } | { ok: false; error: string } {
  if (!isPlainRecord(raw)) {
    return { ok: false, error: "Request body must be a JSON object." }
  }

  const out: TriageActionPatchInput = {}

  if (raw.primarySubmissionId !== undefined) {
    if (
      typeof raw.primarySubmissionId !== "string" ||
      !raw.primarySubmissionId.trim() ||
      raw.primarySubmissionId.length > 128
    ) {
      return { ok: false, error: "primarySubmissionId must be a non-empty string." }
    }
    out.primarySubmissionId = raw.primarySubmissionId.trim()
  }

  if (raw.flag !== undefined) {
    if (raw.flag === null || raw.flag === "") {
      out.flag = null
    } else if (
      typeof raw.flag === "string" &&
      (TRIAGE_FLAGS as readonly string[]).includes(raw.flag)
    ) {
      out.flag = raw.flag as TriageFlag
    } else {
      return { ok: false, error: "flag must be null, spam, suspicious, duplicate, or needs_review." }
    }
  }

  if (raw.note !== undefined) {
    if (raw.note === null) {
      out.note = null
    } else if (typeof raw.note === "string" && raw.note.length <= 2000) {
      out.note = raw.note.trim() || null
    } else {
      return { ok: false, error: "note must be null or a string up to 2000 characters." }
    }
  }

  if (
    out.primarySubmissionId === undefined &&
    out.flag === undefined &&
    out.note === undefined
  ) {
    return { ok: false, error: "Provide primarySubmissionId, flag, or note to update." }
  }

  return { ok: true, value: out }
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
 * Reduces a project's saved triage actions into per-submission statuses.
 */
export function computeSubmissionStatuses(
  actions: TriageAction[],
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
          actorId: action.actorId,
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
            actorId: action.actorId,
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
          actorId: action.actorId,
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

const COMMON_SUBJECT_NAME_KEYS = [
  "artist_name",
  "artistName",
  "subject.name",
  "artist.name",
  "stage_name",
  "stageName",
  "name",
]

export function extractSubmissionLabel(
  record: Record<string, unknown>,
  subjectPaths?: string[],
): string | null {
  if (subjectPaths) {
    for (const path of subjectPaths) {
      if (!path || path.includes("[]")) continue
      const found = readStringAtPath(record, path)
      if (found) return found.slice(0, 120)
    }
  }
  for (const key of COMMON_SUBJECT_NAME_KEYS) {
    const found = readStringAtPath(record, key)
    if (found) return found.slice(0, 120)
  }
  return null
}

export function extractSubmissionRecordId(
  record: Record<string, unknown>,
  idField?: string | null,
  fallbackIndex?: number,
): string | null {
  if (idField) {
    const explicit = readStringAtPath(record, idField)
    if (explicit) return explicit
  }
  for (const key of COMMON_ID_KEYS) {
    const found = readStringAtPath(record, key)
    if (found) return found
  }
  if (typeof fallbackIndex === "number") {
    return `sample-${fallbackIndex + 1}`
  }
  return null
}

export type CleanedSubmissionsOutput = {
  cleaned: Array<Record<string, unknown>>
  originalCount: number
  keptCount: number
  squashedCount: number
  flaggedCount: number
}

/**
 * Produces a deduplicated submission list by dropping squashed entries and annotating
 * kept/flagged/noted entries with `_triage` metadata.
 */
export function buildCleanedSubmissions(
  records: Array<Record<string, unknown>>,
  actions: TriageAction[],
  idField?: string | null,
): CleanedSubmissionsOutput {
  const statuses = computeSubmissionStatuses(actions)
  const cleaned: Array<Record<string, unknown>> = []
  let squashedCount = 0
  let flaggedCount = 0

  records.forEach((record, index) => {
    const id = extractSubmissionRecordId(record, idField, index)
    const status = id ? statuses[id] : undefined
    if (status?.state === "squashed") {
      squashedCount += 1
      return
    }
    if (status) {
      if (status.flags.length > 0) flaggedCount += 1
      cleaned.push({
        ...record,
        _triage: {
          state: status.state,
          squashedSubmissionIds: status.squashedSubmissionIds,
          flags: status.flags,
          notes: status.notes.map((n) => n.note),
        },
      })
    } else {
      cleaned.push(record)
    }
  })

  return {
    cleaned,
    originalCount: records.length,
    keptCount: cleaned.length,
    squashedCount,
    flaggedCount,
  }
}
