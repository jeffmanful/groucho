import { checkRateLimit } from "@/lib/rate-limit"
import { inferSchemaAndQuestions, type JsonSchemaCall } from "@/lib/submission-triage/ai"
import { runSubmissionTriage } from "@/lib/submission-triage/engine"
import { inspectSubmissionShape } from "@/lib/submission-triage/shape"
import {
  getTriageConfig,
  listTriageActions,
  listTriageDismissals,
  saveTriageConfig,
} from "@/lib/submission-triage/store"
import {
  DEFAULT_TRIAGE_RULES,
  MAX_BATCH_SIZE,
  MAX_SAMPLE_SIZE,
  buildCleanedSubmissions,
  parseSubmissionBatch,
  parseTriageConfigPatch,
  type SubmissionTriageConfig,
} from "@/lib/submission-triage/types"

export function checkSubmissionsRateLimit(apiKeyId: string): {
  ok: true
} | {
  ok: false
  retryAfterSeconds: number
} {
  const configured = Number(process.env.GROUCHO_RL_SUBMISSIONS_PER_MINUTE ?? "120")
  const limit = Number.isFinite(configured) && configured > 0 ? configured : 120
  const res = checkRateLimit({
    namespace: "submissions_triage",
    key: apiKeyId,
    limit,
    windowMs: 60_000,
  })
  if (res.ok) return { ok: true }
  return {
    ok: false,
    retryAfterSeconds: Math.max(1, Math.ceil(res.retryAfterMs / 1000)),
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value)
}

export async function handleDiscoverSchema(input: {
  organisationId: string
  projectId: string
  body: unknown
  actorEmail: string | null
  requestId?: string
  callSchema?: JsonSchemaCall
}): Promise<{ status: number; body: Record<string, unknown> }> {
  if (!isRecord(input.body)) {
    return { status: 400, body: { error: "Request body must be a JSON object." } }
  }

  const rawSamples = input.body.sampleSubmissions ?? input.body.submissions
  const existingConfig = await getTriageConfig(input.organisationId, input.projectId)

  const parsedSamples = parseSubmissionBatch(rawSamples, {
    idField: existingConfig?.idField ?? null,
    timestampField: existingConfig?.timestampField ?? null,
    maxItems: MAX_SAMPLE_SIZE,
    allowSyntheticIds: true,
  })
  if (!parsedSamples.ok) {
    return { status: 400, body: { error: parsedSamples.error } }
  }

  const projectContext =
    typeof input.body.projectContext === "string"
      ? input.body.projectContext.trim().slice(0, 4000)
      : existingConfig?.projectContext ?? ""

  const answers: Array<{ questionId: string; answer: string }> = Array.isArray(input.body.answers)
    ? input.body.answers
        .filter(
          (a): a is Record<string, unknown> =>
            isRecord(a) &&
            typeof a.questionId === "string" &&
            typeof a.answer === "string" &&
            a.questionId.trim().length > 0 &&
            a.answer.trim().length > 0,
        )
        .map((a) => ({
          questionId: String(a.questionId).trim().slice(0, 80),
          answer: String(a.answer).trim().slice(0, 1000),
        }))
    : []

  const sampleRecords = parsedSamples.submissions.map((s) => s.data)
  const shape = inspectSubmissionShape(sampleRecords)
  const discovered = await inferSchemaAndQuestions({
    shape,
    sampleRecords,
    projectContext,
    existingConfig,
    answers,
    organisationId: input.organisationId,
    projectId: input.projectId,
    requestId: input.requestId,
    useAi: input.body.useAi !== false,
    callSchema: input.callSchema,
  })

  const hasPendingQuestions = discovered.clarifyingQuestions.some((q) => !q.answer)
  const status: "draft" | "ready" =
    discovered.ready && !hasPendingQuestions ? "ready" : "draft"

  const config = await saveTriageConfig({
    organisationId: input.organisationId,
    projectId: input.projectId,
    status,
    projectContext,
    idField: discovered.idField,
    timestampField: discovered.timestampField,
    fields: discovered.fields,
    clarifyingQuestions: discovered.clarifyingQuestions,
    rules: discovered.rules,
    sampleShape: shape,
    updatedBy: input.actorEmail,
  })

  return {
    status: 200,
    body: {
      config,
      summary: discovered.summary,
      ready: status === "ready",
      clarifyingQuestions: config.clarifyingQuestions,
      aiDegraded: discovered.aiDegraded,
    },
  }
}

export async function handleUpdateTriageConfig(input: {
  organisationId: string
  projectId: string
  body: unknown
  actorEmail: string | null
}): Promise<{ status: number; body: Record<string, unknown> }> {
  const parsed = parseTriageConfigPatch(input.body)
  if (!parsed.ok) {
    return { status: 400, body: { error: parsed.error } }
  }

  const existing = await getTriageConfig(input.organisationId, input.projectId)
  const patch = parsed.value

  const nextFields = patch.fields ?? existing?.fields ?? []
  const nextStatus =
    patch.status ??
    existing?.status ??
    (nextFields.some((f) => f.role !== "ignore") ? "ready" : "draft")

  const config = await saveTriageConfig({
    organisationId: input.organisationId,
    projectId: input.projectId,
    status: nextStatus,
    projectContext: patch.projectContext ?? existing?.projectContext ?? "",
    idField: patch.idField !== undefined ? patch.idField : (existing?.idField ?? null),
    timestampField:
      patch.timestampField !== undefined
        ? patch.timestampField
        : (existing?.timestampField ?? null),
    fields: nextFields,
    clarifyingQuestions: patch.clarifyingQuestions ?? existing?.clarifyingQuestions ?? [],
    rules: patch.rules ?? existing?.rules ?? { ...DEFAULT_TRIAGE_RULES },
    sampleShape: existing?.sampleShape ?? null,
    updatedBy: input.actorEmail,
  })

  return { status: 200, body: { config } }
}

export async function handleAnalyzeTriage(input: {
  organisationId: string
  projectId: string
  body: unknown
  actorEmail: string | null
  requestId?: string
  callSchema?: JsonSchemaCall
}): Promise<{ status: number; body: Record<string, unknown> }> {
  if (!isRecord(input.body)) {
    return { status: 400, body: { error: "Request body must be a JSON object." } }
  }

  let config: SubmissionTriageConfig | null = await getTriageConfig(
    input.organisationId,
    input.projectId,
  )

  if (!config && input.body.autoDiscover === true) {
    const discover = await handleDiscoverSchema({
      organisationId: input.organisationId,
      projectId: input.projectId,
      body: {
        sampleSubmissions: Array.isArray(input.body.submissions)
          ? input.body.submissions.slice(0, MAX_SAMPLE_SIZE)
          : input.body.submissions,
        projectContext:
          typeof input.body.projectContext === "string" ? input.body.projectContext : "",
        useAi: input.body.useAi !== false,
      },
      actorEmail: input.actorEmail,
      requestId: input.requestId,
      callSchema: input.callSchema,
    })
    if (discover.status !== 200) return discover
    config = discover.body.config as SubmissionTriageConfig
  }

  if (!config) {
    return {
      status: 400,
      body: {
        error:
          "Submission triage is not configured for this project yet. Run schema discovery first.",
      },
    }
  }

  const parsedBatch = parseSubmissionBatch(input.body.submissions, {
    idField: config.idField,
    timestampField: config.timestampField,
    maxItems: MAX_BATCH_SIZE,
    allowSyntheticIds: false,
  })
  if (!parsedBatch.ok) {
    return { status: 400, body: { error: parsedBatch.error } }
  }

  const activeConfigPaths = config.fields
    .filter((f) => f.role !== "ignore")
    .map((f) => f.path)
  if (activeConfigPaths.length > 0) {
    const incomingShape = inspectSubmissionShape(
      parsedBatch.submissions.slice(0, 20).map((s) => s.data),
    )
    const incomingPaths = new Set(incomingShape.fields.map((f) => f.path))
    const hasOverlap = activeConfigPaths.some((p) => incomingPaths.has(p))
    if (!hasOverlap) {
      if (input.body.autoDiscover === true) {
        const rediscover = await handleDiscoverSchema({
          organisationId: input.organisationId,
          projectId: input.projectId,
          body: {
            sampleSubmissions: parsedBatch.submissions
              .slice(0, MAX_SAMPLE_SIZE)
              .map((s) => s.data),
            projectContext:
              typeof input.body.projectContext === "string"
                ? input.body.projectContext
                : config.projectContext,
            useAi: input.body.useAi !== false,
          },
          actorEmail: input.actorEmail,
          requestId: input.requestId,
          callSchema: input.callSchema,
        })
        if (rediscover.status !== 200) return rediscover
        config = rediscover.body.config as SubmissionTriageConfig
      } else {
        return {
          status: 400,
          body: {
            error:
              "Your saved triage configuration does not match the fields in this batch. Run 'Analyze data shape' first to map the new fields.",
          },
        }
      }
    }
  }

  const [dismissals, actions] = await Promise.all([
    listTriageDismissals(input.organisationId, input.projectId),
    listTriageActions(input.organisationId, input.projectId),
  ])

  const result = await runSubmissionTriage({
    organisationId: input.organisationId,
    projectId: input.projectId,
    submissions: parsedBatch.submissions,
    config,
    dismissals,
    actions,
    useAi: input.body.useAi !== false,
    saveRun: input.body.saveRun !== false,
    createdBy: input.actorEmail,
    requestId: input.requestId,
    callSchema: input.callSchema,
  })

  if (input.body.includeCleanedRecords === true) {
    const cleaned = buildCleanedSubmissions(
      parsedBatch.submissions.map((s) => s.data),
      actions,
      config.idField,
    )
    return {
      status: 200,
      body: {
        ...result,
        cleanedRecords: cleaned.cleaned,
      } as unknown as Record<string, unknown>,
    }
  }

  return { status: 200, body: result as unknown as Record<string, unknown> }
}
