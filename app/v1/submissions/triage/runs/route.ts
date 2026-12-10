import { NextRequest } from "next/server"
import { listTriageActions, listTriageRuns } from "@/lib/submission-triage/store"
import { computeSubmissionStatuses } from "@/lib/submission-triage/types"
import { authorizeSubmissionsRequest, noStoreJson } from "@/lib/submission-triage/v1-auth"

export async function GET(req: NextRequest) {
  const auth = await authorizeSubmissionsRequest(req)
  if (!auth.ok) return auth.response
  const { organisationId, projectId } = auth.context

  const rawLimit = Number(req.nextUrl.searchParams.get("limit") ?? "1")
  const limit = Number.isFinite(rawLimit)
    ? Math.max(1, Math.min(20, Math.trunc(rawLimit)))
    : 1

  try {
    const [runs, actions] = await Promise.all([
      listTriageRuns(organisationId, projectId, limit),
      listTriageActions(organisationId, projectId),
    ])

    return noStoreJson({
      latest: runs[0] ?? null,
      runs,
      actions,
      submissionStatuses: computeSubmissionStatuses(actions),
    })
  } catch (error) {
    console.error("v1 triage runs list:", error)
    return noStoreJson({ error: "Database error" }, { status: 500 })
  }
}
