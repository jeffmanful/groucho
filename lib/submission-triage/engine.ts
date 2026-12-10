import { assessCandidateClusters, type JsonSchemaCall } from "@/lib/submission-triage/ai"
import {
  buildSubmissionLabels,
  findCandidateClusters,
  type CandidateCluster,
} from "@/lib/submission-triage/candidates"
import { saveTriageRun } from "@/lib/submission-triage/store"
import {
  computeFindingFingerprint,
  computePairFingerprint,
} from "@/lib/submission-triage/fingerprints"
import {
  computeSubmissionStatuses,
  type ResolvedTriageFinding,
  type SubmissionTriageConfig,
  type SubmissionTriageResult,
  type SuppressedTriageFinding,
  type TriageAction,
  type TriageCleanedQueue,
  type TriageCleanedQueueEntry,
  type TriageConfidence,
  type TriageDismissal,
  type TriageFinding,
  type TriageSubmissionInput,
} from "@/lib/submission-triage/types"

const CONFIDENCE_RANK: Record<TriageConfidence, number> = {
  high: 3,
  medium: 2,
  low: 1,
}

function sortFindings(items: TriageFinding[]): TriageFinding[] {
  return [...items].sort((a, b) => {
    const confDiff = CONFIDENCE_RANK[b.confidence] - CONFIDENCE_RANK[a.confidence]
    if (confDiff !== 0) return confDiff
    return b.submissionIds.length - a.submissionIds.length
  })
}

function findMatchingDismissal(
  cluster: CandidateCluster,
  dismissalByFingerprint: Map<string, TriageDismissal>,
  dismissalByPairKey: Map<string, TriageDismissal>,
): TriageDismissal | null {
  const exactAny = dismissalByFingerprint.get(
    computeFindingFingerprint(cluster.baselineCategory, cluster.submissionIds),
  )
  if (exactAny) return exactAny

  // Also check if this exact submission set was dismissed under any category.
  for (const cat of ["collision", "group", "possible_spam"] as const) {
    const fp = computeFindingFingerprint(cat, cluster.submissionIds)
    const hit = dismissalByFingerprint.get(fp)
    if (hit) return hit
  }

  // Pairwise check: for 2-member clusters, check pair key; for >2-member clusters, suppress if every pair is dismissed.
  const ids = cluster.submissionIds
  if (ids.length === 2) {
    const pairKey = [ids[0], ids[1]].sort().join("::")
    return dismissalByPairKey.get(pairKey) ?? null
  }

  if (ids.length > 2) {
    let totalPairs = 0
    let dismissedPairs = 0
    let lastHit: TriageDismissal | null = null
    for (let i = 0; i < ids.length; i++) {
      for (let j = i + 1; j < ids.length; j++) {
        totalPairs += 1
        const pairKey = [ids[i], ids[j]].sort().join("::")
        const hit = dismissalByPairKey.get(pairKey)
        if (hit) {
          dismissedPairs += 1
          lastHit = hit
        }
      }
    }
    if (totalPairs > 0 && dismissedPairs === totalPairs) {
      return lastHit
    }
  }

  return null
}

function findMatchingResolvingAction(
  cluster: CandidateCluster,
  actions: TriageAction[],
): TriageAction | null {
  const candidateFingerprints = new Set(
    (["collision", "group", "possible_spam"] as const).map((cat) =>
      computeFindingFingerprint(cat, cluster.submissionIds),
    ),
  )

  for (const action of actions) {
    if (action.actionType !== "squash" && action.actionType !== "flag") continue
    if (action.fingerprint && candidateFingerprints.has(action.fingerprint)) {
      return action
    }
    if (
      action.actionType === "squash" &&
      cluster.submissionIds.every((id) => action.targetSubmissionIds.includes(id))
    ) {
      return action
    }
  }
  return null
}

/**
 * Runs the full hybrid submission triage pipeline:
 * 1. Deterministic candidate discovery & burst detection
 * 2. Curator dismissal & resolving action filtering
 * 3. AI cluster judgment & grounded reasoning (graceful fallback on failure)
 */
export async function runSubmissionTriage(input: {
  organisationId: string
  projectId: string
  submissions: TriageSubmissionInput[]
  config: SubmissionTriageConfig
  dismissals: TriageDismissal[]
  actions?: TriageAction[]
  useAi?: boolean
  saveRun?: boolean
  createdBy?: string | null
  requestId?: string
  callSchema?: JsonSchemaCall
}): Promise<SubmissionTriageResult> {
  const actions = input.actions ?? []
  const submissionStatuses = computeSubmissionStatuses(actions)
  const candidateClusters = findCandidateClusters(input.submissions, input.config)
  const submissionLabels = buildSubmissionLabels(input.submissions, input.config)

  const dismissalByFingerprint = new Map<string, TriageDismissal>()
  const dismissalByPairKey = new Map<string, TriageDismissal>()
  for (const d of input.dismissals) {
    dismissalByFingerprint.set(d.fingerprint, d)
    if (d.submissionIds.length === 2) {
      const pairKey = [...d.submissionIds].sort().join("::")
      dismissalByPairKey.set(pairKey, d)
      // Also index canonical pair fingerprint in case it was dismissed via pair helper
      const pairFp = computePairFingerprint(d.category, d.submissionIds[0], d.submissionIds[1])
      dismissalByFingerprint.set(pairFp, d)
    }
  }

  const activeClusters: CandidateCluster[] = []
  const suppressedFindings: SuppressedTriageFinding[] = []
  const resolvedFindings: ResolvedTriageFinding[] = []

  for (const cluster of candidateClusters) {
    const resolvingAction = findMatchingResolvingAction(cluster, actions)
    if (resolvingAction) {
      resolvedFindings.push({
        fingerprint: computeFindingFingerprint(
          cluster.baselineCategory,
          cluster.submissionIds,
        ),
        category: cluster.baselineCategory,
        submissionIds: cluster.submissionIds,
        actionId: resolvingAction.id,
        actionType: resolvingAction.actionType,
        primarySubmissionId: resolvingAction.primarySubmissionId,
        flag: resolvingAction.flag,
        note: resolvingAction.note,
      })
      continue
    }

    const dismissal = findMatchingDismissal(
      cluster,
      dismissalByFingerprint,
      dismissalByPairKey,
    )
    if (dismissal) {
      suppressedFindings.push({
        fingerprint: computeFindingFingerprint(
          cluster.baselineCategory,
          cluster.submissionIds,
        ),
        category: cluster.baselineCategory,
        submissionIds: cluster.submissionIds,
        dismissalId: dismissal.id,
        dismissedReason: dismissal.reason,
      })
    } else {
      activeClusters.push(cluster)
    }
  }

  const { assessed, aiDegraded } = await assessCandidateClusters({
    clusters: activeClusters,
    config: input.config,
    organisationId: input.organisationId,
    projectId: input.projectId,
    requestId: input.requestId,
    useAi: input.useAi,
    callSchema: input.callSchema,
  })

  const collisions: TriageFinding[] = []
  const groups: TriageFinding[] = []
  const possibleSpam: TriageFinding[] = []

  for (const cluster of activeClusters) {
    const ai = assessed.get(cluster.clusterId)
    if (ai && !ai.keep) continue

    const category = ai?.category ?? cluster.baselineCategory
    const fingerprint = computeFindingFingerprint(category, cluster.submissionIds)

    // Re-check dismissal under final AI-assigned category as well.
    const postAiDismissal = dismissalByFingerprint.get(fingerprint)
    if (postAiDismissal) {
      suppressedFindings.push({
        fingerprint,
        category,
        submissionIds: cluster.submissionIds,
        dismissalId: postAiDismissal.id,
        dismissedReason: postAiDismissal.reason,
      })
      continue
    }

    const finding: TriageFinding = {
      id: `${category}:${fingerprint}`,
      fingerprint,
      category,
      confidence: ai?.confidence ?? cluster.baselineConfidence,
      title: ai?.title ?? cluster.baselineTitle,
      reasoning: ai?.reasoning || cluster.baselineReasoning,
      recommendedAction: ai?.recommendedAction ?? cluster.baselineRecommendedAction,
      submissionIds: cluster.submissionIds,
      submissions: cluster.submissions,
      evidence: cluster.evidence,
      repeatedWorks: cluster.repeatedWorks,
      newWorks: cluster.newWorks,
    }

    if (category === "collision") collisions.push(finding)
    else if (category === "possible_spam") possibleSpam.push(finding)
    else groups.push(finding)
  }

  const sortedCollisions = sortFindings(collisions)
  const sortedGroups = sortFindings(groups)
  const sortedSpam = sortFindings(possibleSpam)

  const batchIds = new Set(input.submissions.map((s) => s.id))
  const batchFingerprints = new Set(resolvedFindings.map((r) => r.fingerprint))
  const appliedActions = actions.filter(
    (action) =>
      action.targetSubmissionIds.some((id) => batchIds.has(id)) ||
      (action.fingerprint !== null && batchFingerprints.has(action.fingerprint)),
  )

  const keptIds: string[] = []
  const hiddenIds: string[] = []
  const cleanedEntries: TriageCleanedQueueEntry[] = []
  let flaggedInQueue = 0

  for (const sub of input.submissions) {
    const status = submissionStatuses[sub.id]
    if (status?.state === "squashed") {
      hiddenIds.push(sub.id)
      continue
    }
    const flags = status?.flags ?? []
    if (flags.length > 0) flaggedInQueue += 1
    keptIds.push(sub.id)
    cleanedEntries.push({
      id: sub.id,
      label: submissionLabels[sub.id] ?? sub.id,
      submittedAt: sub.submittedAt,
      state: status ? (status.state as "kept" | "flagged" | "noted") : "clean",
      squashedCount: status?.squashedSubmissionIds.length ?? 0,
      squashedSubmissionIds: status?.squashedSubmissionIds ?? [],
      flags,
      notes: status?.notes ?? [],
    })
  }

  const cleanedQueue: TriageCleanedQueue = {
    originalCount: input.submissions.length,
    keptCount: keptIds.length,
    squashedCount: hiddenIds.length,
    flaggedCount: flaggedInQueue,
    keptIds,
    hiddenIds,
    entries: cleanedEntries,
  }

  const squashedSubmissionsCount = hiddenIds.length
  const flaggedSubmissionsCount = flaggedInQueue

  const summary: SubmissionTriageResult["summary"] = {
    totalSubmissions: input.submissions.length,
    candidateClusters: candidateClusters.length,
    collisionCount: sortedCollisions.length,
    groupCount: sortedGroups.length,
    possibleSpamCount: sortedSpam.length,
    suppressedCount: suppressedFindings.length,
    resolvedCount: resolvedFindings.length,
    squashedSubmissionsCount,
    flaggedSubmissionsCount,
    aiDegraded,
  }

  const result: SubmissionTriageResult = {
    runId: null,
    configRevision: input.config.revision,
    generatedAt: new Date().toISOString(),
    summary,
    collisions: sortedCollisions,
    groups: sortedGroups,
    possibleSpam: sortedSpam,
    suppressedFindings,
    resolvedFindings,
    appliedActions,
    submissionStatuses,
    submissionLabels,
    cleanedQueue,
  }

  if (input.saveRun !== false) {
    const runId = await saveTriageRun({
      organisationId: input.organisationId,
      projectId: input.projectId,
      configRevision: input.config.revision,
      submissionCount: input.submissions.length,
      summary,
      result,
      createdBy: input.createdBy ?? null,
    })
    result.runId = runId
  }

  return result
}
