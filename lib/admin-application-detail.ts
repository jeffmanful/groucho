import { cache } from "react"
import { applicationFromRow, withQueueColumns, type QueueRow } from "@/lib/application-queue"
import { applicationHistory } from "@/lib/application-outcomes"
import { adminSessionAssessment, adminSessionReviewerReport } from "@/lib/admin-session-report"
import { parseClientDecisionPolicy, suitabilityBand } from "@/lib/decision-policy"
import type { OrgRole } from "@/lib/org-access"
import { isConcludedSessionStatus } from "@/lib/session-status"
import { supabase } from "@/lib/supabase"

type Scope = { orgId: string; projectId: string; sessionId: string }

type Project = { id: string; name: string; settings: unknown }

export async function buildAdminApplication(scope: Scope, role: OrgRole | "platform", snapshot?: Project) {
  const { orgId, projectId, sessionId } = scope
  const [project, result] = await Promise.all([
    snapshot ?? supabase.from("projects").select("id, name, settings")
      .eq("id", projectId).eq("organisation_id", orgId).maybeSingle().then(({ data }) => data),
    withQueueColumns((columns) => supabase.from("application_review_queue").select(columns)
      .eq("organisation_id", orgId).eq("project_id", projectId).eq("id", sessionId).maybeSingle()),
  ])
  if (result.error?.code === "22P02") return null
  if (result.error) throw result.error
  if (!project || !result.data) return null

  const policy = parseClientDecisionPolicy(project.settings)
  const item = applicationFromRow(result.data as unknown as QueueRow)
  const isOrganisationAdmin = role === "owner" || role === "admin"
  return {
    application: {
      ...item,
      assessment: {
        ...item.assessment,
        suitabilityBand: item.assessment.suitabilityScore === null
          ? null : suitabilityBand(item.assessment.suitabilityScore, policy),
      },
    },
    project: { id: project.id, name: project.name },
    policy: { acceptanceThreshold: policy.acceptanceThreshold, reviewThreshold: policy.reviewThreshold },
    permissions: { canDecide: role === "platform" || isOrganisationAdmin, canCorrect: isOrganisationAdmin },
  }
}

const readSession = cache(async (orgId: string, projectId: string, sessionId: string) => {
  const { data } = await supabase.from("sessions")
    .select("id, persona_id, status, profile, applicant_email")
    .eq("id", sessionId).eq("project_id", projectId).eq("organisation_id", orgId).maybeSingle()
  return data
})

export async function buildAdminSessionTranscript({ orgId, projectId, sessionId }: Scope) {
  const session = await readSession(orgId, projectId, sessionId)
  if (!session) return null

  const concluded = isConcludedSessionStatus(session.status)
  const [messages, verdict, persona] = await Promise.all([
    supabase.from("messages").select("id, role, content, sent_at, metadata")
      .eq("session_id", sessionId).order("sent_at", { ascending: true }),
    concluded ? supabase.from("verdicts").select("payload").eq("session_id", sessionId)
      .order("created_at", { ascending: false }).limit(1).maybeSingle() : null,
    session.persona_id ? supabase.from("personas").select("profile_schema").eq("id", session.persona_id).maybeSingle() : null,
  ])
  if (messages.error) throw messages.error

  const rows = messages.data ?? []
  const verdictPayload = verdict?.data?.payload
  return {
    messages: rows,
    profile: session.profile || verdictPayload?.profile || null,
    reviewerReport: concluded ? adminSessionReviewerReport(rows, verdictPayload?.reviewer_report ?? null) : null,
    assessment: adminSessionAssessment(rows, ["completed", "passed", "redirected", "rejected"].includes(session.status)),
    personaSchema: persona?.data?.profile_schema ?? null,
  }
}

export async function buildAdminApplicationHistory({ orgId, projectId, sessionId }: Scope) {
  const session = await readSession(orgId, projectId, sessionId)
  if (!session) return null

  const [history, earlier] = await Promise.all([
    applicationHistory(session.id as string),
    session.applicant_email ? supabase.from("application_review_queue")
      .select("id, session_id, created_at, queue, decision, decision_reason, decided_at")
      .eq("organisation_id", orgId).eq("project_id", projectId).eq("applicant_email", session.applicant_email)
      .neq("id", session.id).order("created_at", { ascending: false }).limit(5) : null,
  ])
  return { ...history, earlierApplications: earlier?.data ?? [] }
}
