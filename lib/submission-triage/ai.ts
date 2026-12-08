import Anthropic from "@anthropic-ai/sdk"
import { DEFAULT_LOW_COST_ANTHROPIC_MODEL, logLlmUsage, modelFromEnv } from "@/lib/llm-usage"
import type { CandidateCluster } from "@/lib/submission-triage/candidates"
import {
  buildRedactedSamplePreview,
  heuristicSchemaFromShape,
} from "@/lib/submission-triage/shape"
import {
  MAX_AI_CLUSTERS,
  TRIAGE_CATEGORIES,
  TRIAGE_FIELD_ROLES,
  normalizeTriageRules,
  type SampleShapeSummary,
  type SubmissionTriageConfig,
  type TriageCategory,
  type TriageClarifyingQuestion,
  type TriageConfidence,
  type TriageFieldMapping,
  type TriageFieldRole,
  type TriageRules,
} from "@/lib/submission-triage/types"

const TRIAGE_MODEL_ENV = "GROUCHO_SUBMISSION_TRIAGE_MODEL"

export type JsonSchemaCall = (opts: {
  model: string
  system: string
  userContent: string
  schema: Record<string, unknown>
  operation: string
  organisationId?: string
  projectId?: string
  requestId?: string
}) => Promise<unknown>

let anthropicClient: Anthropic | null = null
function getAnthropicClient(): Anthropic {
  if (!anthropicClient) anthropicClient = new Anthropic()
  return anthropicClient
}

async function defaultJsonSchemaCall(opts: {
  model: string
  system: string
  userContent: string
  schema: Record<string, unknown>
  operation: string
  organisationId?: string
  projectId?: string
  requestId?: string
}): Promise<unknown> {
  if (!process.env.ANTHROPIC_API_KEY) {
    throw new Error("ANTHROPIC_API_KEY is not configured")
  }

  const response = await getAnthropicClient().messages.create({
    model: opts.model,
    max_tokens: 3072,
    system: opts.system,
    output_config: {
      format: {
        type: "json_schema",
        schema: opts.schema,
      },
    },
    messages: [{ role: "user", content: opts.userContent }],
  })

  await logLlmUsage({
    operation: opts.operation,
    provider: "anthropic",
    model: opts.model,
    usage: response.usage,
    providerResponseId: response.id,
    requestId: opts.requestId,
    organisationId: opts.organisationId,
    projectId: opts.projectId,
  })

  if (response.stop_reason === "max_tokens" || response.stop_reason === "refusal") {
    throw new Error(`Anthropic stop_reason: ${response.stop_reason}`)
  }

  const textBlock = response.content.find((block) => block.type === "text")
  if (!textBlock || textBlock.type !== "text") {
    throw new Error("No text block returned from Anthropic")
  }

  return JSON.parse(textBlock.text)
}

const DISCOVERY_SCHEMA: Record<string, unknown> = {
  type: "object",
  additionalProperties: false,
  properties: {
    summary: { type: "string" },
    ready: { type: "boolean" },
    idField: { anyOf: [{ type: "string" }, { type: "null" }] },
    timestampField: { anyOf: [{ type: "string" }, { type: "null" }] },
    fields: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        properties: {
          path: { type: "string" },
          role: { type: "string", enum: [...TRIAGE_FIELD_ROLES] },
          label: { type: "string" },
          notes: { type: "string" },
        },
        required: ["path", "role", "label", "notes"],
      },
    },
    rules: {
      type: "object",
      additionalProperties: false,
      properties: {
        allowRepeatSubjectWithNewWork: { type: "boolean" },
        allowRepresentativeMultipleSubjects: { type: "boolean" },
        burstWindowMinutes: { type: "integer" },
        burstThreshold: { type: "integer" },
        spamHints: { type: "array", items: { type: "string" } },
        collisionHints: { type: "array", items: { type: "string" } },
        groupHints: { type: "array", items: { type: "string" } },
      },
      required: [
        "allowRepeatSubjectWithNewWork",
        "allowRepresentativeMultipleSubjects",
        "burstWindowMinutes",
        "burstThreshold",
        "spamHints",
        "collisionHints",
        "groupHints",
      ],
    },
    clarifyingQuestions: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        properties: {
          id: { type: "string" },
          question: { type: "string" },
          whyItMatters: { type: "string" },
          suggestedOptions: { type: "array", items: { type: "string" } },
        },
        required: ["id", "question", "whyItMatters", "suggestedOptions"],
      },
    },
  },
  required: [
    "summary",
    "ready",
    "idField",
    "timestampField",
    "fields",
    "rules",
    "clarifyingQuestions",
  ],
}

const CLUSTER_ASSESSMENT_SCHEMA: Record<string, unknown> = {
  type: "object",
  additionalProperties: false,
  properties: {
    assessments: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        properties: {
          clusterId: { type: "string" },
          keep: { type: "boolean" },
          category: { type: "string", enum: [...TRIAGE_CATEGORIES] },
          confidence: { type: "string", enum: ["high", "medium", "low"] },
          title: { type: "string" },
          reasoning: { type: "string" },
          recommendedAction: { type: "string" },
        },
        required: [
          "clusterId",
          "keep",
          "category",
          "confidence",
          "title",
          "reasoning",
          "recommendedAction",
        ],
      },
    },
  },
  required: ["assessments"],
}

export type DiscoverSchemaResult = {
  summary: string
  ready: boolean
  idField: string | null
  timestampField: string | null
  fields: TriageFieldMapping[]
  rules: TriageRules
  clarifyingQuestions: TriageClarifyingQuestion[]
  aiDegraded: boolean
}

export async function inferSchemaAndQuestions(input: {
  shape: SampleShapeSummary
  sampleRecords: Record<string, unknown>[]
  projectContext: string
  existingConfig: SubmissionTriageConfig | null
  answers: Array<{ questionId: string; answer: string }>
  organisationId: string
  projectId: string
  requestId?: string
  useAi?: boolean
  callSchema?: JsonSchemaCall
}): Promise<DiscoverSchemaResult> {
  const heuristic = heuristicSchemaFromShape(
    input.shape,
    input.projectContext,
    input.existingConfig?.rules,
  )

  // Apply explicit user answers to heuristic fallback rules as well.
  const answerMap = new Map(
    input.answers
      .filter((a) => a.questionId.trim() && a.answer.trim())
      .map((a) => [a.questionId.trim(), a.answer.trim()]),
  )

  if (input.useAi === false) {
    const remainingQuestions = heuristic.clarifyingQuestions.map((q) => ({
      ...q,
      answer: answerMap.get(q.id) ?? null,
    }))
    return { ...heuristic, clarifyingQuestions: remainingQuestions, aiDegraded: false }
  }

  const allowedPaths = new Set(input.shape.fields.map((f) => f.path))
  const model = modelFromEnv(TRIAGE_MODEL_ENV, DEFAULT_LOW_COST_ANTHROPIC_MODEL)
  const call = input.callSchema ?? defaultJsonSchemaCall

  const system = `You are Groucho's submission schema analyst.
Inspect the summarized field paths and redacted sample records for a client's submission feed.
Your job:
1. Map ONLY field paths present in sampleShape.fields to triage roles:
   - strong_id: external unique subject/artist ID
   - profile_url: artist/creator social or profile link (including handle columns like instagram_handle, tiktok_handle, youtube_handle)
   - work_url: submitted track/work/portfolio URL (including track link arrays or JSON-encoded URL arrays like tracks)
   - work_title: submitted track/work title (never map URL fields or artist name fields here)
   - subject_name: artist/subject display name (e.g. artist_name, subject.name)
   - submitter: submitter/manager/representative email (e.g. email, submitterEmail) or ID
   - free_text: bio, notes, pitch text useful for copy-paste detection
   - status: lifecycle status (e.g. active/archived)
   - ignore: envelope metadata, image/avatar URLs, numeric metrics (followers/views/popularity), or irrelevant fields
2. Configure triage rules grounded in projectContext and any user answers already provided.
3. Ask 0 to 4 concise, high-signal clarifyingQuestions ONLY for genuine ambiguities not yet resolved by projectContext or answers (for example: whether reps can submit multiple artists, whether repeat artists with new tracks are groups rather than collisions, or how bursts/same-name matches should be treated). Never ask generic filler questions. Drop questions already answered by the user.`

  const userPayload = {
    projectContext: input.projectContext,
    sampleShape: input.shape,
    redactedSamplePreview: buildRedactedSamplePreview(input.sampleRecords, 8),
    previousConfig: input.existingConfig
      ? {
          idField: input.existingConfig.idField,
          timestampField: input.existingConfig.timestampField,
          fields: input.existingConfig.fields,
          rules: input.existingConfig.rules,
          clarifyingQuestions: input.existingConfig.clarifyingQuestions,
        }
      : null,
    userAnswers: input.answers,
  }

  try {
    const raw = (await call({
      model,
      system,
      userContent: JSON.stringify(userPayload),
      schema: DISCOVERY_SCHEMA,
      operation: "submission_triage_discover",
      organisationId: input.organisationId,
      projectId: input.projectId,
      requestId: input.requestId,
    })) as Record<string, unknown>

    const validFields: TriageFieldMapping[] = Array.isArray(raw.fields)
      ? raw.fields
          .filter(
            (f): f is Record<string, unknown> =>
              Boolean(f) &&
              typeof f === "object" &&
              typeof (f as Record<string, unknown>).path === "string" &&
              allowedPaths.has((f as Record<string, unknown>).path as string) &&
              (TRIAGE_FIELD_ROLES as readonly string[]).includes(
                String((f as Record<string, unknown>).role),
              ),
          )
          .map((f) => ({
            path: String(f.path),
            role: f.role as TriageFieldRole,
            ...(typeof f.label === "string" && f.label.trim() ? { label: f.label.trim().slice(0, 80) } : {}),
            ...(typeof f.notes === "string" && f.notes.trim() ? { notes: f.notes.trim().slice(0, 240) } : {}),
          }))
      : heuristic.fields

    // Ensure every discovered path appears once (fill omitted paths with heuristic role).
    const mappedPaths = new Set(validFields.map((f) => f.path))
    for (const fallbackField of heuristic.fields) {
      if (!mappedPaths.has(fallbackField.path)) {
        validFields.push(fallbackField)
      }
    }

    const questions: TriageClarifyingQuestion[] = Array.isArray(raw.clarifyingQuestions)
      ? raw.clarifyingQuestions
          .filter(
            (q): q is Record<string, unknown> =>
              Boolean(q) &&
              typeof q === "object" &&
              typeof (q as Record<string, unknown>).id === "string" &&
              typeof (q as Record<string, unknown>).question === "string",
          )
          .slice(0, 4)
          .map((q) => {
            const id = String(q.id).trim().slice(0, 80)
            return {
              id,
              question: String(q.question).trim().slice(0, 400),
              whyItMatters:
                typeof q.whyItMatters === "string" ? q.whyItMatters.trim().slice(0, 400) : "",
              suggestedOptions: Array.isArray(q.suggestedOptions)
                ? q.suggestedOptions
                    .filter((o): o is string => typeof o === "string" && o.trim().length > 0)
                    .map((o) => o.trim().slice(0, 120))
                    .slice(0, 4)
                : [],
              answer: answerMap.get(id) ?? null,
            }
          })
      : []

    return {
      summary:
        typeof raw.summary === "string" && raw.summary.trim()
          ? raw.summary.trim().slice(0, 600)
          : heuristic.summary,
      ready: typeof raw.ready === "boolean" ? raw.ready : heuristic.ready,
      idField:
        typeof raw.idField === "string" && allowedPaths.has(raw.idField)
          ? raw.idField
          : heuristic.idField,
      timestampField:
        typeof raw.timestampField === "string" && allowedPaths.has(raw.timestampField)
          ? raw.timestampField
          : heuristic.timestampField,
      fields: validFields,
      rules: normalizeTriageRules(raw.rules),
      clarifyingQuestions: questions,
      aiDegraded: false,
    }
  } catch {
    const fallbackQuestions = heuristic.clarifyingQuestions.map((q) => ({
      ...q,
      answer: answerMap.get(q.id) ?? null,
    }))
    return {
      ...heuristic,
      clarifyingQuestions: fallbackQuestions,
      aiDegraded: true,
    }
  }
}

export type AssessedCluster = {
  clusterId: string
  keep: boolean
  category: TriageCategory
  confidence: TriageConfidence
  title: string
  reasoning: string
  recommendedAction: string
}

export async function assessCandidateClusters(input: {
  clusters: CandidateCluster[]
  config: SubmissionTriageConfig
  organisationId: string
  projectId: string
  requestId?: string
  useAi?: boolean
  callSchema?: JsonSchemaCall
}): Promise<{ assessed: Map<string, AssessedCluster>; aiDegraded: boolean }> {
  const assessed = new Map<string, AssessedCluster>()
  if (input.clusters.length === 0 || input.useAi === false) {
    return { assessed, aiDegraded: false }
  }

  const targetClusters = input.clusters.slice(0, MAX_AI_CLUSTERS)
  const model = modelFromEnv(TRIAGE_MODEL_ENV, DEFAULT_LOW_COST_ANTHROPIC_MODEL)
  const call = input.callSchema ?? defaultJsonSchemaCall
  let aiDegraded = input.clusters.length > MAX_AI_CLUSTERS

  const system = `You are Groucho's submission triage analyst.
Review each candidate cluster of submissions and decide whether it is a real issue/relationship to surface to a human curator.
Categories:
- "collision": duplicate or conflicting submissions for the same subject + same work, or repeat subject when rules disallow repeats.
- "group": related submissions that give curators helpful context (e.g., same artist returning with new works, or related entries to inspect together).
- "possible_spam": rapid bursts, copy-paste submissions, mass-shared links, or coordinated abuse.

Strict rules:
- Cite ONLY concrete IDs, URLs, titles, names, and timestamps present in the cluster payload. Never invent field values or external facts.
- Refer to entries by artist/subject name in title, reasoning, and recommendedAction rather than raw submission IDs (include a submission ID only if needed to disambiguate).
- Honor projectContext and rules (especially allowRepeatSubjectWithNewWork and allowRepresentativeMultipleSubjects).
- Submissions sharing the same artist/subject name are already grouped into one unified cluster so the curator can do one global squash. Treat them as the same artist by default whenever there is no identity conflict—do NOT downplay obvious multi-submission pile-ups or duplicates just because individual entries used different links or omitted a profile URL.
- Only flag "possible multiple artists sharing a name" and lower confidence when conflicting_identities evidence or clearly distinct bios/locations/same-platform profiles show genuinely different artists (e.g., two unrelated artists with different Instagram handles).
- Set keep=false for clear false positives (e.g. a representative legitimately submitting distinct artists when allowed, or unrelated entries).`

  const BATCH_SIZE = 10
  for (let offset = 0; offset < targetClusters.length; offset += BATCH_SIZE) {
    const batch = targetClusters.slice(offset, offset + BATCH_SIZE)
    const userPayload = {
      projectContext: input.config.projectContext,
      rules: input.config.rules,
      clusters: batch.map((c) => ({
        clusterId: c.clusterId,
        baselineCategory: c.baselineCategory,
        evidence: c.evidence,
        repeatedWorks: c.repeatedWorks,
        newWorks: c.newWorks,
        submissions: c.projections,
      })),
    }

    try {
      const raw = (await call({
        model,
        system,
        userContent: JSON.stringify(userPayload),
        schema: CLUSTER_ASSESSMENT_SCHEMA,
        operation: "submission_triage_assess",
        organisationId: input.organisationId,
        projectId: input.projectId,
        requestId: input.requestId,
      })) as { assessments?: unknown }

      if (!Array.isArray(raw.assessments)) {
        aiDegraded = true
        continue
      }

      for (const item of raw.assessments) {
        if (!item || typeof item !== "object") continue
        const rec = item as Record<string, unknown>
        if (typeof rec.clusterId !== "string") continue
        const category = (TRIAGE_CATEGORIES as readonly string[]).includes(String(rec.category))
          ? (rec.category as TriageCategory)
          : "group"
        const confidence: TriageConfidence =
          rec.confidence === "high" || rec.confidence === "medium" || rec.confidence === "low"
            ? rec.confidence
            : "medium"
        assessed.set(rec.clusterId, {
          clusterId: rec.clusterId,
          keep: Boolean(rec.keep),
          category,
          confidence,
          title:
            typeof rec.title === "string" && rec.title.trim()
              ? rec.title.trim().slice(0, 160)
              : "Related submissions",
          reasoning:
            typeof rec.reasoning === "string" && rec.reasoning.trim()
              ? rec.reasoning.trim().slice(0, 600)
              : "",
          recommendedAction:
            typeof rec.recommendedAction === "string" && rec.recommendedAction.trim()
              ? rec.recommendedAction.trim().slice(0, 300)
              : "Review submissions together.",
        })
      }
    } catch {
      aiDegraded = true
    }
  }

  return { assessed, aiDegraded }
}
