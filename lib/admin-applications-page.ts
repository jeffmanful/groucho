import { applicationFromRow, applicationQueueMetrics, countApplicationsByQueue, listApplications, parseApplicationQueueFilters, withBand } from "@/lib/application-queue"
import { parseClientDecisionPolicy, suitabilityBand } from "@/lib/decision-policy"

export async function buildAdminApplicationsPage(input: {
  organisationId: string
  projectId: string
  settings: unknown
  search: URLSearchParams
}) {
  const { organisationId, projectId, settings, search } = input
  const policy = parseClientDecisionPolicy(settings)
  const filters = withBand(parseApplicationQueueFilters(search), search.get("band"), policy)
  const page = listApplications({ organisationId, projectId, filters })
  const [{ rows, total }, counts, metrics] = await Promise.all([
    page,
    countApplicationsByQueue({ organisationId, projectId, filters, matchingPageTotal: page.then(({ total }) => total) }),
    applicationQueueMetrics({ organisationId, projectId }),
  ])

  return {
    applications: rows.map((row) => {
      const item = applicationFromRow(row)
      return {
        ...item,
        assessment: {
          ...item.assessment,
          suitabilityBand: item.assessment.suitabilityScore === null
            ? null : suitabilityBand(item.assessment.suitabilityScore, policy),
        },
      }
    }),
    total,
    counts,
    metrics,
    filters,
    policy: { acceptanceThreshold: policy.acceptanceThreshold, reviewThreshold: policy.reviewThreshold },
  }
}
