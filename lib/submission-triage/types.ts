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
  fieldPath: string
  value: string
  submissionIds: string[]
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

export type TriageResultSummary = {
  totalSubmissions: number
  candidateClusters: number
  collisionCount: number
  groupCount: number
  possibleSpamCount: number
  suppressedCount: number
  aiDegraded: boolean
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
