import { supabase } from "@/lib/supabase"
import {
  DEFAULT_TRIAGE_RULES,
  normalizeTriageRules,
  type SampleShapeSummary,
  type SubmissionTriageConfig,
  type SubmissionTriageResult,
  type TriageCategory,
  type TriageClarifyingQuestion,
  type TriageDismissal,
  type TriageFieldMapping,
  type TriageRules,
  type TriageRunSummary,
} from "@/lib/submission-triage/types"

type ConfigRow = {
  id: string
  organisation_id: string
  project_id: string
  revision: number
  status: "draft" | "ready"
  project_context: string
  id_field: string | null
  timestamp_field: string | null
  fields: unknown
  clarifying_questions: unknown
  rules: unknown
  sample_shape: unknown
  updated_by: string | null
  created_at: string
  updated_at: string
}

type DismissalRow = {
  id: string
  organisation_id: string
  project_id: string
  fingerprint: string
  category: TriageCategory
  submission_ids: string[]
  evidence_signature: string | null
  reason: string | null
  actor_id: string | null
  created_at: string
}

type RunRow = {
  id: string
  config_revision: number
  submission_count: number
  summary: unknown
  result: unknown
  created_by: string | null
  created_at: string
}

function mapConfigRow(row: ConfigRow): SubmissionTriageConfig {
  return {
    id: row.id,
    organisationId: row.organisation_id,
    projectId: row.project_id,
    revision: row.revision,
    status: row.status,
    projectContext: row.project_context ?? "",
    idField: row.id_field ?? null,
    timestampField: row.timestamp_field ?? null,
    fields: Array.isArray(row.fields) ? (row.fields as TriageFieldMapping[]) : [],
    clarifyingQuestions: Array.isArray(row.clarifying_questions)
      ? (row.clarifying_questions as TriageClarifyingQuestion[])
      : [],
    rules: normalizeTriageRules(row.rules ?? DEFAULT_TRIAGE_RULES),
    sampleShape: (row.sample_shape as SampleShapeSummary | null) ?? null,
    updatedBy: row.updated_by ?? null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

function mapDismissalRow(row: DismissalRow): TriageDismissal {
  return {
    id: row.id,
    organisationId: row.organisation_id,
    projectId: row.project_id,
    fingerprint: row.fingerprint,
    category: row.category,
    submissionIds: Array.isArray(row.submission_ids) ? row.submission_ids : [],
    evidenceSignature: row.evidence_signature ?? null,
    reason: row.reason ?? null,
    actorId: row.actor_id ?? null,
    createdAt: row.created_at,
  }
}

export async function getTriageConfig(
  organisationId: string,
  projectId: string,
): Promise<SubmissionTriageConfig | null> {
  const { data, error } = await supabase
    .from("submission_triage_configs")
    .select("*")
    .eq("organisation_id", organisationId)
    .eq("project_id", projectId)
    .maybeSingle()

  if (error) throw error
  return data ? mapConfigRow(data as ConfigRow) : null
}

export async function saveTriageConfig(input: {
  organisationId: string
  projectId: string
  status: "draft" | "ready"
  projectContext: string
  idField: string | null
  timestampField: string | null
  fields: TriageFieldMapping[]
  clarifyingQuestions: TriageClarifyingQuestion[]
  rules: TriageRules
  sampleShape: SampleShapeSummary | null
  updatedBy: string | null
}): Promise<SubmissionTriageConfig> {
  const existing = await getTriageConfig(input.organisationId, input.projectId)
  const now = new Date().toISOString()

  if (!existing) {
    const { data, error } = await supabase
      .from("submission_triage_configs")
      .insert({
        organisation_id: input.organisationId,
        project_id: input.projectId,
        revision: 1,
        status: input.status,
        project_context: input.projectContext,
        id_field: input.idField,
        timestamp_field: input.timestampField,
        fields: input.fields,
        clarifying_questions: input.clarifyingQuestions,
        rules: input.rules,
        sample_shape: input.sampleShape,
        updated_by: input.updatedBy,
        created_at: now,
        updated_at: now,
      })
      .select("*")
      .single()
    if (error) throw error
    return mapConfigRow(data as ConfigRow)
  }

  const { data, error } = await supabase
    .from("submission_triage_configs")
    .update({
      revision: existing.revision + 1,
      status: input.status,
      project_context: input.projectContext,
      id_field: input.idField,
      timestamp_field: input.timestampField,
      fields: input.fields,
      clarifying_questions: input.clarifyingQuestions,
      rules: input.rules,
      sample_shape: input.sampleShape,
      updated_by: input.updatedBy,
      updated_at: now,
    })
    .eq("id", existing.id!)
    .eq("organisation_id", input.organisationId)
    .eq("project_id", input.projectId)
    .select("*")
    .single()

  if (error) throw error
  return mapConfigRow(data as ConfigRow)
}

export async function listTriageDismissals(
  organisationId: string,
  projectId: string,
): Promise<TriageDismissal[]> {
  const { data, error } = await supabase
    .from("submission_triage_dismissals")
    .select("*")
    .eq("organisation_id", organisationId)
    .eq("project_id", projectId)
    .order("created_at", { ascending: false })

  if (error) throw error
  return ((data ?? []) as DismissalRow[]).map(mapDismissalRow)
}

export async function upsertTriageDismissal(input: {
  organisationId: string
  projectId: string
  fingerprint: string
  category: TriageCategory
  submissionIds: string[]
  evidenceSignature: string | null
  reason: string | null
  actorId: string | null
}): Promise<{ dismissal: TriageDismissal; created: boolean }> {
  const { data: existing, error: fetchErr } = await supabase
    .from("submission_triage_dismissals")
    .select("*")
    .eq("organisation_id", input.organisationId)
    .eq("project_id", input.projectId)
    .eq("fingerprint", input.fingerprint)
    .maybeSingle()

  if (fetchErr) throw fetchErr
  if (existing) {
    return { dismissal: mapDismissalRow(existing as DismissalRow), created: false }
  }

  const { data, error } = await supabase
    .from("submission_triage_dismissals")
    .insert({
      organisation_id: input.organisationId,
      project_id: input.projectId,
      fingerprint: input.fingerprint,
      category: input.category,
      submission_ids: input.submissionIds,
      evidence_signature: input.evidenceSignature,
      reason: input.reason,
      actor_id: input.actorId,
    })
    .select("*")
    .single()

  if (error) {
    if (error.code === "23505") {
      const { data: raced } = await supabase
        .from("submission_triage_dismissals")
        .select("*")
        .eq("organisation_id", input.organisationId)
        .eq("project_id", input.projectId)
        .eq("fingerprint", input.fingerprint)
        .maybeSingle()
      if (raced) return { dismissal: mapDismissalRow(raced as DismissalRow), created: false }
    }
    throw error
  }

  return { dismissal: mapDismissalRow(data as DismissalRow), created: true }
}

export async function deleteTriageDismissal(
  organisationId: string,
  projectId: string,
  dismissalId: string,
): Promise<boolean> {
  const { data, error } = await supabase
    .from("submission_triage_dismissals")
    .delete()
    .eq("id", dismissalId)
    .eq("organisation_id", organisationId)
    .eq("project_id", projectId)
    .select("id")

  if (error) {
    if (error.code === "22P02") return false
    throw error
  }
  return Array.isArray(data) && data.length > 0
}

export async function listTriageRuns(
  organisationId: string,
  projectId: string,
  limit = 15,
): Promise<TriageRunSummary[]> {
  const { data, error } = await supabase
    .from("submission_triage_runs")
    .select("*")
    .eq("organisation_id", organisationId)
    .eq("project_id", projectId)
    .order("created_at", { ascending: false })
    .limit(limit)

  if (error) throw error
  return ((data ?? []) as RunRow[]).map((row) => ({
    id: row.id,
    configRevision: row.config_revision,
    submissionCount: row.submission_count,
    summary: row.summary as TriageRunSummary["summary"],
    result: row.result as SubmissionTriageResult,
    createdBy: row.created_by ?? null,
    createdAt: row.created_at,
  }))
}

export async function saveTriageRun(input: {
  organisationId: string
  projectId: string
  configRevision: number
  submissionCount: number
  summary: SubmissionTriageResult["summary"]
  result: SubmissionTriageResult
  createdBy: string | null
}): Promise<string> {
  const { data, error } = await supabase
    .from("submission_triage_runs")
    .insert({
      organisation_id: input.organisationId,
      project_id: input.projectId,
      config_revision: input.configRevision,
      submission_count: input.submissionCount,
      summary: input.summary,
      result: input.result,
      created_by: input.createdBy,
    })
    .select("id")
    .single()

  if (error) throw error
  return (data as { id: string }).id
}
