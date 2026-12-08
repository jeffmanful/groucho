import { NextResponse } from "next/server"
import { projectRoute, serverError } from "@/lib/admin-project-route"
import {
  getTriageConfig,
  listTriageActions,
  listTriageDismissals,
  listTriageRuns,
} from "@/lib/submission-triage/store"
import { computeSubmissionStatuses } from "@/lib/submission-triage/types"
import { noStoreJson } from "@/lib/submission-triage/v1-auth"

export async function GET(
  _req: Request,
  { params }: { params: Promise<{ orgId: string; projectId: string }> },
) {
  const route = await projectRoute(params, "member")
  if (!route.ok) return route.response
  const { orgId, projectId } = route.value

  try {
    const [config, dismissals, actions, recentRuns] = await Promise.all([
      getTriageConfig(orgId, projectId),
      listTriageDismissals(orgId, projectId),
      listTriageActions(orgId, projectId),
      listTriageRuns(orgId, projectId, 15),
    ])
    return noStoreJson({
      config,
      dismissals,
      actions,
      submissionStatuses: computeSubmissionStatuses(actions),
      recentRuns,
    })
  } catch (error) {
    const res = serverError("admin triage get:", error)
    return new NextResponse(res.body, {
      status: res.status,
      headers: { "Cache-Control": "no-store", "Content-Type": "application/json" },
    })
  }
}
