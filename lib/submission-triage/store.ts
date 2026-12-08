import { supabase } from "@/lib/supabase"
import {
  DEFAULT_TRIAGE_RULES,
  normalizeTriageRules,
  type SampleShapeSummary,
  type SubmissionTriageConfig,
  type SubmissionTriageResult,
  type TriageAction,
  type TriageActionInput,
  type TriageActionPatchInput,
  type TriageActionType,
  type TriageCategory,
  type TriageClarifyingQuestion,
  type TriageDismissal,
  type TriageFieldMapping,
  type TriageFlag,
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

type ActionRow = {
  id: string
  organisation_id: string
  project_id: string
  fingerprint: string | null
  finding_category: TriageCategory | null
  action_type: TriageActionType
  primary_submission_id: string | null
  target_submission_ids: string[]
  flag: TriageFlag | null
  note: string | null
  actor_id: string | null
  created_at: string
  updated_at: string
}

function mapActionRow(row: ActionRow): TriageAction {
  const targets = Array.isArray(row.target_submission_ids) ? row.target_submission_ids : []
  const primary = row.primary_submission_id ?? null
  return {
    id: row.id,
    organisationId: row.organisation_id,
    projectId: row.project_id,
    fingerprint: row.fingerprint ?? null,
    findingCategory: row.finding_category ?? null,
    actionType: row.action_type,
    primarySubmissionId: primary,
    targetSubmissionIds: targets,
    squashedSubmissionIds:
      row.action_type === "squash" && primary
        ? targets.filter((id) => id !== primary)
        : [],
    flag: row.flag ?? null,
    note: row.note ?? null,
    actorId: row.actor_id ?? null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

export async function listTriageActions(
  organisationId: string,
  projectId: string,
): Promise<TriageAction[]> {
  const { data, error } = await supabase
    .from("submission_triage_actions")
    .select("*")
    .eq("organisation_id", organisationId)
    .eq("project_id", projectId)
    .order("created_at", { ascending: false })

  if (error) throw error
  return ((data ?? []) as ActionRow[]).map(mapActionRow)
}

export async function createTriageAction(
  input: TriageActionInput & { organisationId: string; projectId: string },
): Promise<TriageAction> {
  const now = new Date().toISOString()
  const { data, error } = await supabase
    .from("submission_triage_actions")
    .insert({
      organisation_id: input.organisationId,
      project_id: input.projectId,
      fingerprint: input.fingerprint,
      finding_category: input.findingCategory,
      action_type: input.actionType,
      primary_submission_id: input.primarySubmissionId,
      target_submission_ids: input.targetSubmissionIds,
      flag: input.flag,
      note: input.note,
      actor_id: input.actorId,
      created_at: now,
      updated_at: now,
    })
    .select("*")
    .single()

  if (error) throw error
  return mapActionRow(data as ActionRow)
}

export async function updateTriageAction(
  organisationId: string,
  projectId: string,
  actionId: string,
  patch: TriageActionPatchInput,
): Promise<
  | { ok: true; action: TriageAction | null }
  | { ok: false; error: string }
> {
  const { data: existing, error: readErr } = await supabase
    .from("submission_triage_actions")
    .select("*")
    .eq("id", actionId)
    .eq("organisation_id", organisationId)
    .eq("project_id", projectId)
    .maybeSingle()

  if (readErr) {
    if (readErr.code === "22P02") return { ok: true, action: null }
    throw readErr
  }
  if (!existing) return { ok: true, action: null }

  const row = existing as ActionRow
  if (patch.primarySubmissionId !== undefined) {
    if (row.action_type !== "squash") {
      return { ok: false, error: "primarySubmissionId can only be updated on squash actions." }
    }
    if (!row.target_submission_ids.includes(patch.primarySubmissionId)) {
      return {
        ok: false,
        error: "primarySubmissionId must be one of the action's targetSubmissionIds.",
      }
    }
  }
  if (row.action_type === "flag" && patch.flag === null) {
    return { ok: false, error: "Cannot clear flag on a flag action; delete the action instead." }
  }
  if (row.action_type === "note" && patch.note === null) {
    return { ok: false, error: "Cannot clear note on a note action; delete the action instead." }
  }

  const updates: Record<string, unknown> = {
    updated_at: new Date().toISOString(),
  }
  if (patch.primarySubmissionId !== undefined) {
    updates.primary_submission_id = patch.primarySubmissionId
  }
  if (patch.flag !== undefined) updates.flag = patch.flag
  if (patch.note !== undefined) updates.note = patch.note

  const { data: updated, error: updateErr } = await supabase
    .from("submission_triage_actions")
    .update(updates)
    .eq("id", actionId)
    .eq("organisation_id", organisationId)
    .eq("project_id", projectId)
    .select("*")
    .single()

  if (updateErr) throw updateErr
  return { ok: true, action: mapActionRow(updated as ActionRow) }
}

export async function deleteTriageAction(
  organisationId: string,
  projectId: string,
  actionId: string,
): Promise<boolean> {
  const { data, error } = await supabase
    .from("submission_triage_actions")
    .delete()
    .eq("id", actionId)
    .eq("organisation_id", organisationId)
    .eq("project_id", projectId)
    .select("id")

  if (error) {
    if (error.code === "22P02") return false
    throw error
  }
  return Array.isArray(data) && data.length > 0
}
