import { createHash } from "node:crypto"
import {
  canonicalizeUrl,
  normalizeEmailOrHandle,
  normalizeFreeText,
  normalizeName,
  normalizeStrongId,
  normalizeTitle,
} from "@/lib/submission-triage/normalize"
import { extractPathValues } from "@/lib/submission-triage/shape"
import {
  computeEvidenceSignature,
  computeFindingFingerprint,
} from "@/lib/submission-triage/fingerprints"
import {
  MAX_CLUSTER_FANOUT,
  type SubmissionTriageConfig,
  type TriageCategory,
  type TriageConfidence,
  type TriageEvidence,
  type TriageFieldRole,
  type TriageSubmissionInput,
} from "@/lib/submission-triage/types"

export type SubmissionProjection = {
  id: string
  index: number
  submittedAt: string | null
  submittedAtMs: number | null
  status: string | null
  valuesByRole: Record<TriageFieldRole, Array<{ path: string; raw: string; normalized: string }>>
  works: Array<{ key: string; display: string }>
  contentHash: string | null
}

export type CandidateCluster = {
  clusterId: string
  submissionIds: string[]
  evidence: TriageEvidence[]
  repeatedWorks: string[]
  newWorks: string[]
  baselineCategory: TriageCategory
  baselineConfidence: TriageConfidence
  baselineTitle: string
  baselineReasoning: string
  baselineRecommendedAction: string
  projections: Array<{
    id: string
    submittedAt: string | null
    status: string | null
    fields: Record<string, string[]>
  }>
}

function normalizeForRole(role: TriageFieldRole, raw: string): string | null {
  switch (role) {
    case "strong_id": {
      const n = normalizeStrongId(raw)
      return n || null
    }
    case "profile_url":
    case "work_url":
      return canonicalizeUrl(raw)
    case "subject_name": {
      const n = normalizeName(raw)
      return n || null
    }
    case "work_title": {
      const n = normalizeTitle(raw)
      return n || null
    }
    case "submitter": {
      const n = normalizeEmailOrHandle(raw)
      return n || null
    }
    case "free_text": {
      const n = normalizeFreeText(raw)
      return n.length >= 40 ? n : null
    }
    case "status": {
      const n = raw.trim().toLowerCase()
      return n || null
    }
    case "ignore":
      return null
  }
}

function emptyRoleMap(): SubmissionProjection["valuesByRole"] {
  return {
    strong_id: [],
    profile_url: [],
    work_url: [],
    work_title: [],
    subject_name: [],
    submitter: [],
    free_text: [],
    status: [],
    ignore: [],
  }
}

function projectSubmissions(
  submissions: TriageSubmissionInput[],
  config: SubmissionTriageConfig,
): SubmissionProjection[] {
  const activeMappings = config.fields.filter((f) => f.role !== "ignore")

  return submissions.map((sub, index) => {
    const valuesByRole = emptyRoleMap()
    const seenPerRole = new Map<TriageFieldRole, Set<string>>()

    for (const mapping of activeMappings) {
      const raws = extractPathValues(sub.data, mapping.path)
      for (const raw of raws) {
        const normalized = normalizeForRole(mapping.role, raw)
        if (!normalized) continue
        let seen = seenPerRole.get(mapping.role)
        if (!seen) {
          seen = new Set<string>()
          seenPerRole.set(mapping.role, seen)
        }
        if (seen.has(normalized)) continue
        seen.add(normalized)
        valuesByRole[mapping.role].push({ path: mapping.path, raw, normalized })
      }
    }

    const workEntries: Array<{ key: string; display: string }> = []
    const workKeys = new Set<string>()
    for (const entry of valuesByRole.work_url) {
      if (!workKeys.has(entry.normalized)) {
        workKeys.add(entry.normalized)
        workEntries.push({ key: `url:${entry.normalized}`, display: entry.raw })
      }
    }
    if (workEntries.length === 0) {
      for (const entry of valuesByRole.work_title) {
        if (!workKeys.has(entry.normalized)) {
          workKeys.add(entry.normalized)
          workEntries.push({ key: `title:${entry.normalized}`, display: entry.raw })
        }
      }
    }

    const fingerprintParts: string[] = []
    for (const role of ["profile_url", "work_url", "work_title", "subject_name", "free_text"] as const) {
      for (const v of valuesByRole[role]) {
        fingerprintParts.push(`${role}:${v.normalized}`)
      }
    }
    const contentHash =
      fingerprintParts.length > 0
        ? createHash("sha256").update(fingerprintParts.sort().join("|")).digest("hex").slice(0, 16)
        : null

    const parsedMs = sub.submittedAt ? Date.parse(sub.submittedAt) : Number.NaN

    return {
      id: sub.id,
      index,
      submittedAt: sub.submittedAt,
      submittedAtMs: Number.isFinite(parsedMs) ? parsedMs : null,
      status: valuesByRole.status[0]?.raw ?? null,
      valuesByRole,
      works: workEntries,
      contentHash,
    }
  })
}

class UnionFind {
  private parent = new Map<string, string>()

  find(x: string): string {
    const p = this.parent.get(x)
    if (!p || p === x) {
      this.parent.set(x, x)
      return x
    }
    const root = this.find(p)
    this.parent.set(x, root)
    return root
  }

  union(a: string, b: string): void {
    const ra = this.find(a)
    const rb = this.find(b)
    if (ra !== rb) this.parent.set(rb, ra)
  }
}

type InvertedBucket = {
  kind: TriageEvidence["kind"]
  fieldPath: string
  displayValue: string
  normalized: string
  ids: string[]
}

function buildCompactProjection(proj: SubmissionProjection) {
  const fields: Record<string, string[]> = {}
  for (const [role, entries] of Object.entries(proj.valuesByRole)) {
    if (role === "ignore" || role === "status" || entries.length === 0) continue
    fields[role] = entries.slice(0, 6).map((e) => e.raw.slice(0, 180))
  }
  return {
    id: proj.id,
    submittedAt: proj.submittedAt,
    status: proj.status,
    fields,
  }
}

function computeWorksDiff(members: SubmissionProjection[]): {
  repeatedWorks: string[]
  newWorks: string[]
} {
  const ordered = [...members].sort((a, b) => {
    if (a.submittedAtMs !== null && b.submittedAtMs !== null && a.submittedAtMs !== b.submittedAtMs) {
      return a.submittedAtMs - b.submittedAtMs
    }
    return a.index - b.index
  })

  if (ordered.length < 2) return { repeatedWorks: [], newWorks: [] }

  const workCounts = new Map<string, { display: string; count: number }>()
  for (const m of ordered) {
    for (const w of m.works) {
      const existing = workCounts.get(w.key)
      if (existing) existing.count += 1
      else workCounts.set(w.key, { display: w.display, count: 1 })
    }
  }

  const repeatedWorks = [...workCounts.values()]
    .filter((w) => w.count > 1)
    .map((w) => w.display)

  const priorKeys = new Set<string>()
  for (const m of ordered.slice(0, -1)) {
    for (const w of m.works) priorKeys.add(w.key)
  }
  const latest = ordered[ordered.length - 1]
  const newWorks = latest.works
    .filter((w) => !priorKeys.has(w.key))
    .map((w) => w.display)

  return { repeatedWorks, newWorks }
}

function classifyClusterBaseline(
  members: SubmissionProjection[],
  evidence: TriageEvidence[],
  repeatedWorks: string[],
  newWorks: string[],
  config: SubmissionTriageConfig,
): {
  category: TriageCategory
  confidence: TriageConfidence
  title: string
  reasoning: string
  recommendedAction: string
} {
  const hasBurst = evidence.some((e) => e.kind === "rapid_burst")
  const hasIdenticalContent = evidence.some((e) => e.kind === "identical_content")
  const hasMassValue = evidence.some((e) => e.kind === "mass_shared_value")
  const hasStrongSubject = evidence.some(
    (e) => e.kind === "shared_strong_id" || e.kind === "shared_profile_url",
  )
  const hasSharedWorkUrl = evidence.some((e) => e.kind === "shared_work_url")
  const hasSharedWorkTitle = evidence.some((e) => e.kind === "shared_work_title")
  const hasSharedName = evidence.some((e) => e.kind === "shared_subject_name")
  const hasSharedSubmitter = evidence.some((e) => e.kind === "shared_submitter")

  const subjectLabel =
    members.find((m) => m.valuesByRole.subject_name[0]?.raw)?.valuesByRole.subject_name[0]?.raw ??
    members[0]?.id ??
    "Submission"

  if (hasMassValue || hasBurst || (hasIdenticalContent && members.length >= 3)) {
    const reasons: string[] = []
    if (hasBurst) {
      const burstEv = evidence.find((e) => e.kind === "rapid_burst")
      reasons.push(
        `${members.length} submissions arrived in a rapid burst (${burstEv?.value ?? "short window"})`,
      )
    }
    if (hasIdenticalContent) {
      reasons.push("identical or copy-pasted submission content across records")
    }
    if (hasMassValue) {
      reasons.push("an abnormally high number of submissions share the same link or value")
    }
    return {
      category: "possible_spam",
      confidence: hasBurst && (hasIdenticalContent || hasSharedWorkUrl) ? "high" : "medium",
      title: `Possible spam pattern around ${subjectLabel} (${members.length} submissions)`,
      reasoning: `Flagged due to ${reasons.join("; ")}.`,
      recommendedAction:
        "Inspect the burst records together and dismiss or bulk-decline duplicate spam entries.",
    }
  }

  if (
    hasStrongSubject &&
    repeatedWorks.length === 0 &&
    newWorks.length > 0 &&
    config.rules.allowRepeatSubjectWithNewWork
  ) {
    return {
      category: "group",
      confidence: "high",
      title: `Related submissions for ${subjectLabel} (${members.length} submissions)`,
      reasoning: `Same artist matched on strong identifier (${evidence
        .filter((e) => e.kind === "shared_strong_id" || e.kind === "shared_profile_url")
        .map((e) => e.value)
        .slice(0, 2)
        .join(", ")}), submitting new material (${newWorks.slice(0, 2).join(", ")}).`,
      recommendedAction:
        "Review together as a returning artist with new works; no collision action required unless policy caps entries.",
    }
  }

  if (hasStrongSubject && (hasSharedWorkUrl || repeatedWorks.length > 0 || hasIdenticalContent)) {
    return {
      category: "collision",
      confidence: "high",
      title: `Duplicate submission for ${subjectLabel}`,
      reasoning: `Matched on artist identity and repeated work (${(repeatedWorks[0] ?? evidence.find((e) => e.kind === "shared_work_url")?.value ?? "same content").slice(0, 100)}).`,
      recommendedAction: "Confirm collision and keep only the canonical submission in review.",
    }
  }

  if (hasStrongSubject && !config.rules.allowRepeatSubjectWithNewWork) {
    return {
      category: "collision",
      confidence: "high",
      title: `Repeat submission for ${subjectLabel}`,
      reasoning: `Matched on strong artist identity and project rules disallow multiple submissions per subject.`,
      recommendedAction: "Confirm duplicate per project rules.",
    }
  }

  if (hasStrongSubject) {
    return {
      category: "group",
      confidence: "high",
      title: `Related submissions for ${subjectLabel}`,
      reasoning: `Matched on strong subject identifier across ${members.length} submissions.`,
      recommendedAction: "Review submissions together for artist context.",
    }
  }

  if (hasSharedWorkUrl) {
    return {
      category: "collision",
      confidence: "medium",
      title: `Shared track/work link across ${members.length} submissions`,
      reasoning: `Submissions share the same work URL (${evidence.find((e) => e.kind === "shared_work_url")?.value ?? ""}) without matching artist profile links.`,
      recommendedAction:
        "Verify whether this is a duplicate submission, collaboration, or unauthorized re-upload.",
    }
  }

  if (hasIdenticalContent) {
    return {
      category: "possible_spam",
      confidence: "medium",
      title: `Identical submission copy across ${members.length} entries`,
      reasoning: "Submissions contain identical mapped content or pitch text.",
      recommendedAction: "Check for duplicate form submissions or copy-paste spam.",
    }
  }

  if (hasSharedWorkTitle && hasSharedName) {
    return {
      category: "collision",
      confidence: "medium",
      title: `Matching artist name and work title (${subjectLabel})`,
      reasoning: `Both subject name and work title match across ${members.length} submissions, though strong URLs/IDs were absent.`,
      recommendedAction: "Confirm whether these are duplicate entries before merging or declining.",
    }
  }

  if (hasSharedName) {
    return {
      category: "group",
      confidence: "low",
      title: `Shared artist name "${subjectLabel}" (${members.length} submissions)`,
      reasoning:
        "Only the artist name matches; no shared profile URL, strong ID, or work link was found. Could be unrelated artists sharing a name.",
      recommendedAction: "Check artist links manually before treating as the same artist.",
    }
  }

  if (hasSharedSubmitter) {
    return {
      category: "group",
      confidence: "low",
      title: `Shared submitter across ${members.length} submissions`,
      reasoning: "Submissions share the same submitter contact or handle.",
      recommendedAction:
        "Verify whether this is an artist representative or repeat submitter.",
    }
  }

  return {
    category: "group",
    confidence: "low",
    title: `Related candidate (${members.length} submissions)`,
    reasoning: "Weak similarity detected across submission fields.",
    recommendedAction: "Inspect manually or dismiss if unrelated.",
  }
}

function finalizeCluster(
  clusterId: string,
  memberIds: string[],
  projById: Map<string, SubmissionProjection>,
  evidence: TriageEvidence[],
  config: SubmissionTriageConfig,
): CandidateCluster {
  const members = memberIds
    .map((id) => projById.get(id))
    .filter((p): p is SubmissionProjection => Boolean(p))
    .sort((a, b) => a.index - b.index)

  const { repeatedWorks, newWorks } = computeWorksDiff(members)
  const baseline = classifyClusterBaseline(
    members,
    evidence,
    repeatedWorks,
    newWorks,
    config,
  )

  return {
    clusterId,
    submissionIds: members.map((m) => m.id),
    evidence,
    repeatedWorks,
    newWorks,
    baselineCategory: baseline.category,
    baselineConfidence: baseline.confidence,
    baselineTitle: baseline.title,
    baselineReasoning: baseline.reasoning,
    baselineRecommendedAction: baseline.recommendedAction,
    projections: members.slice(0, 15).map(buildCompactProjection),
  }
}

function distinctStrongIdentity(a: SubmissionProjection, b: SubmissionProjection): boolean {
  const aIds = new Set(a.valuesByRole.strong_id.map((v) => v.normalized))
  const bIds = new Set(b.valuesByRole.strong_id.map((v) => v.normalized))
  if (aIds.size > 0 && bIds.size > 0) {
    const overlaps = [...aIds].some((id) => bIds.has(id))
    if (!overlaps) return true
  }
  const aProfiles = new Set(a.valuesByRole.profile_url.map((v) => v.normalized))
  const bProfiles = new Set(b.valuesByRole.profile_url.map((v) => v.normalized))
  if (aProfiles.size > 0 && bProfiles.size > 0) {
    const overlaps = [...aProfiles].some((url) => bProfiles.has(url))
    if (!overlaps) return true
  }
  return false
}

/**
 * Deterministically extracts candidate clusters across up to 2,000 submissions
 * using the project's learned field mappings, fan-out protection, and burst detection.
 */
export function findCandidateClusters(
  submissions: TriageSubmissionInput[],
  config: SubmissionTriageConfig,
): CandidateCluster[] {
  const projections = projectSubmissions(submissions, config)
  const projById = new Map(projections.map((p) => [p.id, p]))

  const roleToKind: Partial<Record<TriageFieldRole, TriageEvidence["kind"]>> = {
    strong_id: "shared_strong_id",
    profile_url: "shared_profile_url",
    work_url: "shared_work_url",
    subject_name: "shared_subject_name",
    work_title: "shared_work_title",
    submitter: "shared_submitter",
  }

  const buckets = new Map<string, InvertedBucket>()

  for (const proj of projections) {
    for (const [role, kind] of Object.entries(roleToKind) as Array<
      [TriageFieldRole, TriageEvidence["kind"]]
    >) {
      for (const item of proj.valuesByRole[role]) {
        const bucketKey = `${role}:${item.normalized}`
        const existing = buckets.get(bucketKey)
        if (existing) {
          if (!existing.ids.includes(proj.id)) existing.ids.push(proj.id)
        } else {
          buckets.set(bucketKey, {
            kind,
            fieldPath: item.path,
            displayValue: item.raw.slice(0, 200),
            normalized: item.normalized,
            ids: [proj.id],
          })
        }
      }
    }
  }

  const contentBuckets = new Map<string, string[]>()
  for (const proj of projections) {
    if (!proj.contentHash) continue
    const list = contentBuckets.get(proj.contentHash) ?? []
    list.push(proj.id)
    contentBuckets.set(proj.contentHash, list)
  }

  const freeTextBuckets = new Map<string, { fieldPath: string; preview: string; ids: string[] }>()
  for (const proj of projections) {
    for (const item of proj.valuesByRole.free_text) {
      const existing = freeTextBuckets.get(item.normalized)
      if (existing) {
        if (!existing.ids.includes(proj.id)) existing.ids.push(proj.id)
      } else {
        freeTextBuckets.set(item.normalized, {
          fieldPath: item.path,
          preview: item.raw.slice(0, 140),
          ids: [proj.id],
        })
      }
    }
  }

  // Fan-out protection: cap any normalized value shared across > MAX_CLUSTER_FANOUT submissions.
  const massFanoutClusters: CandidateCluster[] = []
  const cappedBucketKeys = new Set<string>()

  for (const [bucketKey, bucket] of buckets.entries()) {
    if (bucket.ids.length > MAX_CLUSTER_FANOUT) {
      cappedBucketKeys.add(bucketKey)
      const cappedIds = bucket.ids.slice(0, 25)
      const evidence: TriageEvidence[] = [
        {
          kind: "mass_shared_value",
          fieldPath: bucket.fieldPath,
          value: `${bucket.displayValue} (${bucket.ids.length} submissions)`,
          submissionIds: cappedIds,
        },
      ]
      massFanoutClusters.push(
        finalizeCluster(
          `mass:${computeEvidenceSignature(evidence)}`,
          cappedIds,
          projById,
          evidence,
          config,
        ),
      )
    }
  }

  // Strong union-find over strong_id, profile_url, work_url, and identical content hashes.
  const uf = new UnionFind()
  const strongRoles = new Set<TriageEvidence["kind"]>([
    "shared_strong_id",
    "shared_profile_url",
    "shared_work_url",
  ])

  for (const [bucketKey, bucket] of buckets.entries()) {
    if (cappedBucketKeys.has(bucketKey) || bucket.ids.length < 2) continue
    if (!strongRoles.has(bucket.kind)) continue
    const first = bucket.ids[0]
    for (let i = 1; i < bucket.ids.length; i++) {
      uf.union(first, bucket.ids[i])
    }
  }

  for (const ids of contentBuckets.values()) {
    if (ids.length < 2 || ids.length > MAX_CLUSTER_FANOUT) continue
    const first = ids[0]
    for (let i = 1; i < ids.length; i++) {
      uf.union(first, ids[i])
    }
  }

  // Burst detection over submitter / strong_id / profile_url / subject_name buckets with timestamps.
  const burstWindowsMs = config.rules.burstWindowMinutes * 60_000
  const burstThreshold = config.rules.burstThreshold
  const burstGroups: Array<{ ids: string[]; evidence: TriageEvidence }> = []

  for (const [bucketKey, bucket] of buckets.entries()) {
    if (cappedBucketKeys.has(bucketKey) || bucket.ids.length < burstThreshold) continue
    if (
      bucket.kind !== "shared_submitter" &&
      bucket.kind !== "shared_strong_id" &&
      bucket.kind !== "shared_profile_url" &&
      bucket.kind !== "shared_subject_name"
    ) {
      continue
    }
    const timed = bucket.ids
      .map((id) => projById.get(id))
      .filter((p): p is SubmissionProjection => Boolean(p && p.submittedAtMs !== null))
      .sort((a, b) => (a.submittedAtMs ?? 0) - (b.submittedAtMs ?? 0))

    if (timed.length < burstThreshold) continue
    let left = 0
    let bestWindow: SubmissionProjection[] = []
    for (let right = 0; right < timed.length; right++) {
      while ((timed[right].submittedAtMs ?? 0) - (timed[left].submittedAtMs ?? 0) > burstWindowsMs) {
        left += 1
      }
      const span = timed.slice(left, right + 1)
      if (span.length >= burstThreshold && span.length > bestWindow.length) {
        bestWindow = span
      }
    }
    if (bestWindow.length >= burstThreshold) {
      const burstIds = bestWindow.map((p) => p.id)
      const first = burstIds[0]
      for (let i = 1; i < burstIds.length; i++) {
        uf.union(first, burstIds[i])
      }
      burstGroups.push({
        ids: burstIds,
        evidence: {
          kind: "rapid_burst",
          fieldPath: bucket.fieldPath,
          value: `${bestWindow.length} submissions within ${config.rules.burstWindowMinutes}m via ${bucket.displayValue}`,
          submissionIds: burstIds,
        },
      })
    }
  }

  // Collect strong connected components (>= 2 members).
  const components = new Map<string, string[]>()
  for (const proj of projections) {
    const root = uf.find(proj.id)
    const list = components.get(root) ?? []
    list.push(proj.id)
    components.set(root, list)
  }

  const clusters: CandidateCluster[] = [...massFanoutClusters]
  const strongComponentOfId = new Map<string, string>()

  for (const [root, memberIds] of components.entries()) {
    if (memberIds.length < 2) continue
    const memberSet = new Set(memberIds)
    for (const id of memberIds) strongComponentOfId.set(id, root)

    const evidence: TriageEvidence[] = []
    for (const [bucketKey, bucket] of buckets.entries()) {
      if (cappedBucketKeys.has(bucketKey)) continue
      const matching = bucket.ids.filter((id) => memberSet.has(id))
      if (matching.length >= 2) {
        evidence.push({
          kind: bucket.kind,
          fieldPath: bucket.fieldPath,
          value: bucket.displayValue,
          submissionIds: matching,
        })
      }
    }
    for (const ft of freeTextBuckets.values()) {
      const matching = ft.ids.filter((id) => memberSet.has(id))
      if (matching.length >= 2) {
        evidence.push({
          kind: "identical_content",
          fieldPath: ft.fieldPath,
          value: ft.preview,
          submissionIds: matching,
        })
      }
    }
    for (const ids of contentBuckets.values()) {
      const matching = ids.filter((id) => memberSet.has(id))
      if (matching.length >= 2 && !evidence.some((e) => e.kind === "identical_content")) {
        evidence.push({
          kind: "identical_content",
          fieldPath: "submission",
          value: "Identical mapped fields across submissions",
          submissionIds: matching,
        })
      }
    }
    for (const bg of burstGroups) {
      if (bg.ids.some((id) => memberSet.has(id))) {
        evidence.push(bg.evidence)
      }
    }

    clusters.push(
      finalizeCluster(
        `strong:${computeFindingFingerprint("collision", memberIds)}`,
        memberIds,
        projById,
        evidence,
        config,
      ),
    )
  }

  // Soft-link candidates (subject_name, work_title, submitter) that are NOT already in the same strong cluster.
  const softPairEvidence = new Map<string, { idA: string; idB: string; evidence: TriageEvidence[] }>()

  for (const [bucketKey, bucket] of buckets.entries()) {
    if (cappedBucketKeys.has(bucketKey) || bucket.ids.length < 2) continue
    if (strongRoles.has(bucket.kind)) continue

    // Cap pairwise fan-out per soft bucket to keep runtime bounded.
    const limited = bucket.ids.slice(0, 25)
    for (let i = 0; i < limited.length; i++) {
      for (let j = i + 1; j < limited.length; j++) {
        const idA = limited[i]
        const idB = limited[j]
        const compA = strongComponentOfId.get(idA)
        const compB = strongComponentOfId.get(idB)
        if (compA && compA === compB) continue

        const projA = projById.get(idA)
        const projB = projById.get(idB)
        if (!projA || !projB) continue

        // Respect allowRepresentativeMultipleSubjects when pairs share ONLY submitter and clearly differ in subject identity.
        if (
          bucket.kind === "shared_submitter" &&
          config.rules.allowRepresentativeMultipleSubjects &&
          distinctStrongIdentity(projA, projB)
        ) {
          continue
        }

        const pair = [idA, idB].sort()
        const key = `${pair[0]}::${pair[1]}`
        const entry = softPairEvidence.get(key) ?? {
          idA: pair[0],
          idB: pair[1],
          evidence: [],
        }
        entry.evidence.push({
          kind: bucket.kind,
          fieldPath: bucket.fieldPath,
          value: bucket.displayValue,
          submissionIds: pair,
        })
        softPairEvidence.set(key, entry)
      }
    }
  }

  for (const entry of softPairEvidence.values()) {
    const projA = projById.get(entry.idA)
    const projB = projById.get(entry.idB)
    if (!projA || !projB) continue

    // If the only evidence is shared_submitter and rep multiple subjects is allowed, skip unless another signal exists.
    if (
      entry.evidence.every((e) => e.kind === "shared_submitter") &&
      config.rules.allowRepresentativeMultipleSubjects
    ) {
      continue
    }

    const pair = [entry.idA, entry.idB]
    clusters.push(
      finalizeCluster(
        `soft:${computeFindingFingerprint("group", pair)}`,
        pair,
        projById,
        entry.evidence,
        config,
      ),
    )
  }

  return clusters
}
