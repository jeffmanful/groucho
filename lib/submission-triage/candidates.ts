import { createHash } from "node:crypto"
import { redactPiiInText } from "@/lib/profile-extraction"
import {
  canonicalizeProfileValue,
  canonicalizeUrl,
  normalizeEmailOrHandle,
  normalizeFreeText,
  normalizeName,
  normalizeNameKey,
  normalizeStrongId,
  normalizeTitle,
} from "@/lib/submission-triage/normalize"
import { extractPathValues } from "@/lib/submission-triage/shape"
import { computeFindingFingerprint } from "@/lib/submission-triage/fingerprints"
import {
  MAX_CLUSTER_FANOUT,
  type SubmissionTriageConfig,
  type TriageCategory,
  type TriageConfidence,
  type TriageEvidence,
  type TriageFieldRole,
  type TriageSubmissionInput,
  type TriageSubmissionRef,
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
  submissions: TriageSubmissionRef[]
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

function normalizeForRole(
  role: TriageFieldRole,
  raw: string,
  fieldPath: string,
): string | null {
  switch (role) {
    case "strong_id": {
      const n = normalizeStrongId(raw)
      return n || null
    }
    case "profile_url":
      return canonicalizeProfileValue(raw, fieldPath)
    case "work_url":
      return canonicalizeUrl(raw)
    case "subject_name": {
      const n = normalizeNameKey(raw)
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
        const normalized = normalizeForRole(mapping.role, raw, mapping.path)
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

function safeDisplayValue(
  role: TriageFieldRole,
  raw: string,
  normalized: string,
  maxLen = 200,
): string {
  if (role === "submitter" || /[^\s@]+@[^\s@]+\.[^\s@]+/.test(raw)) {
    const token = createHash("sha256").update(normalized).digest("hex").slice(0, 8)
    return `submitter #${token}`
  }
  return redactPiiInText(raw).trim().slice(0, maxLen)
}

function buildCompactProjection(proj: SubmissionProjection) {
  const fields: Record<string, string[]> = {}
  for (const [role, entries] of Object.entries(proj.valuesByRole)) {
    if (role === "ignore" || role === "status" || entries.length === 0) continue
    fields[role] = entries
      .slice(0, 6)
      .map((e) => safeDisplayValue(role as TriageFieldRole, e.raw, e.normalized, 180))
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

function extractProfileHost(canonicalUrl: string): string {
  const slashIdx = canonicalUrl.indexOf("/")
  return slashIdx === -1 ? canonicalUrl : canonicalUrl.slice(0, slashIdx)
}

function profileHandleCore(canonicalUrl: string): string {
  const slashIdx = canonicalUrl.indexOf("/")
  const tail = slashIdx === -1 ? canonicalUrl : canonicalUrl.slice(slashIdx + 1)
  return tail
    .toLowerCase()
    .replace(/^@+/, "")
    .replace(/(?:official|officiel|offical|music)/g, "")
    .replace(/[^a-z0-9]/g, "")
}

function areCompatibleHandles(a: string, b: string): boolean {
  const coreA = profileHandleCore(a)
  const coreB = profileHandleCore(b)
  if (!coreA || !coreB) return false
  if (coreA === coreB) return true
  if (coreA.length >= 4 && coreB.length >= 4) {
    return coreA.includes(coreB) || coreB.includes(coreA)
  }
  return false
}

function detectIdentityConflicts(members: SubmissionProjection[]): {
  hasConflict: boolean
  summary: string | null
  fieldPath: string
} {
  const strongIdField =
    members.find((m) => m.valuesByRole.strong_id[0]?.path)?.valuesByRole.strong_id[0]?.path ??
    "strong_id"
  const distinctStrongIds = new Map<string, string>()
  const sharedStrongIds = new Map<string, number>()

  for (const m of members) {
    for (const item of m.valuesByRole.strong_id) {
      if (!distinctStrongIds.has(item.normalized)) {
        distinctStrongIds.set(item.normalized, item.raw)
      }
      sharedStrongIds.set(item.normalized, (sharedStrongIds.get(item.normalized) ?? 0) + 1)
    }
  }
  const hasSharedStrongId = [...sharedStrongIds.values()].some((count) => count >= 2)
  if (distinctStrongIds.size >= 2 && !hasSharedStrongId) {
    const vals = [...distinctStrongIds.values()].slice(0, 3)
    return {
      hasConflict: true,
      summary: `Different subject IDs (${vals.join(" vs ")})`,
      fieldPath: strongIdField,
    }
  }

  const sharedWorkUrls = new Map<string, number>()
  const sharedProfiles = new Map<string, number>()
  for (const m of members) {
    for (const item of m.valuesByRole.work_url) {
      sharedWorkUrls.set(item.normalized, (sharedWorkUrls.get(item.normalized) ?? 0) + 1)
    }
    for (const item of m.valuesByRole.profile_url) {
      sharedProfiles.set(item.normalized, (sharedProfiles.get(item.normalized) ?? 0) + 1)
    }
  }
  const hasSharedWorkUrl = [...sharedWorkUrls.values()].some((count) => count >= 2)
  const hasSharedProfileUrl = [...sharedProfiles.values()].some((count) => count >= 2)

  // If submissions are already strongly linked via ID, track, or exact profile, handle typos are not conflicts.
  if (hasSharedStrongId || hasSharedWorkUrl || hasSharedProfileUrl) {
    return { hasConflict: false, summary: null, fieldPath: "subject" }
  }

  const profileByHost = new Map<string, Map<string, { raw: string; path: string }>>()
  for (const m of members) {
    for (const item of m.valuesByRole.profile_url) {
      const host = extractProfileHost(item.normalized)
      let hostMap = profileByHost.get(host)
      if (!hostMap) {
        hostMap = new Map()
        profileByHost.set(host, hostMap)
      }
      if (!hostMap.has(item.normalized)) {
        hostMap.set(item.normalized, { raw: item.raw, path: item.path })
      }
    }
  }

  for (const [host, variants] of profileByHost.entries()) {
    if (variants.size >= 2) {
      const keys = [...variants.keys()]
      let incompatiblePair: [string, string] | null = null
      for (let i = 0; i < keys.length && !incompatiblePair; i++) {
        for (let j = i + 1; j < keys.length; j++) {
          if (!areCompatibleHandles(keys[i], keys[j])) {
            incompatiblePair = [keys[i], keys[j]]
            break
          }
        }
      }
      if (incompatiblePair) {
        const rawA = variants.get(incompatiblePair[0])?.raw ?? incompatiblePair[0]
        const rawB = variants.get(incompatiblePair[1])?.raw ?? incompatiblePair[1]
        const pathA = variants.get(incompatiblePair[0])?.path ?? "profile_url"
        return {
          hasConflict: true,
          summary: `Different profiles on ${host}: ${rawA} vs ${rawB}`,
          fieldPath: pathA,
        }
      }
    }
  }

  return { hasConflict: false, summary: null, fieldPath: "subject" }
}

function displayLabelForProjection(proj: SubmissionProjection): string {
  const raw =
    proj.valuesByRole.subject_name[0]?.raw ??
    proj.valuesByRole.profile_url[0]?.raw ??
    proj.valuesByRole.work_title[0]?.raw ??
    proj.id
  return redactPiiInText(raw).trim().slice(0, 120) || proj.id
}

function dominantSubjectLabel(members: SubmissionProjection[]): string {
  const counts = new Map<string, { display: string; count: number; firstIndex: number }>()
  for (const member of members) {
    const entry = member.valuesByRole.subject_name[0]
    if (!entry) continue
    const existing = counts.get(entry.normalized)
    if (existing) {
      existing.count += 1
    } else {
      counts.set(entry.normalized, {
        display: redactPiiInText(entry.raw).trim().slice(0, 120) || member.id,
        count: 1,
        firstIndex: member.index,
      })
    }
  }
  if (counts.size > 0) {
    const ranked = [...counts.values()].sort(
      (a, b) => b.count - a.count || a.firstIndex - b.firstIndex,
    )
    return ranked[0].display
  }
  return members[0] ? displayLabelForProjection(members[0]) : "Submission"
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
  const conflictEv = evidence.find((e) => e.kind === "conflicting_identities")
  const hasConflictingIdentities = Boolean(conflictEv)

  const subjectLabel = dominantSubjectLabel(members)

  if (
    hasConflictingIdentities &&
    !hasStrongSubject &&
    !hasSharedWorkUrl &&
    !hasBurst &&
    !hasIdenticalContent
  ) {
    return {
      category: "group",
      confidence: "low",
      title: `Shared artist name "${subjectLabel}" — possible multiple artists (${members.length} submissions)`,
      reasoning: `Submissions share the name "${subjectLabel}" but carry conflicting identity signals (${conflictEv?.value ?? "distinct profiles"}). Verify whether these are different artists before squashing.`,
      recommendedAction:
        "Check artist profiles before squashing; dismiss if they are different artists.",
    }
  }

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
        `Squash all ${members.length} entries into one and flag as spam, or dismiss false positives.`,
    }
  }

  if (
    (hasStrongSubject || hasSharedName) &&
    !hasConflictingIdentities &&
    members.length >= config.rules.burstThreshold
  ) {
    const clearRepeat =
      repeatedWorks.length > 0 ||
      newWorks.length === 0 ||
      hasSharedWorkUrl ||
      hasIdenticalContent ||
      hasBurst
    return {
      category: "possible_spam",
      confidence: clearRepeat ? "high" : "medium",
      title: `Repeated submissions for ${subjectLabel} (${members.length} submissions)`,
      reasoning: clearRepeat
        ? `${members.length} submissions target "${subjectLabel}" with repeated or overlapping material and no conflicting artist identities.`
        : `${members.length} submissions share the artist "${subjectLabel}" across the queue with no conflicting artist identities.`,
      recommendedAction: `Squash all ${members.length} entries into one and flag as spam.`,
    }
  }

  if (
    (hasStrongSubject || hasSharedName) &&
    !hasConflictingIdentities &&
    (hasSharedWorkUrl || repeatedWorks.length > 0 || hasIdenticalContent || hasSharedWorkTitle)
  ) {
    return {
      category: "collision",
      confidence: hasStrongSubject || hasSharedWorkUrl || hasIdenticalContent ? "high" : "medium",
      title: `Duplicate submission for ${subjectLabel} (${members.length} submissions)`,
      reasoning: `Matched on artist "${subjectLabel}" and repeated work (${(repeatedWorks[0] ?? evidence.find((e) => e.kind === "shared_work_url")?.value ?? evidence.find((e) => e.kind === "shared_work_title")?.value ?? "same content").slice(0, 100)}).`,
      recommendedAction: `Squash all ${members.length} entries into one canonical submission.`,
    }
  }

  if (
    (hasStrongSubject || hasSharedName) &&
    !hasConflictingIdentities &&
    repeatedWorks.length === 0 &&
    newWorks.length > 0 &&
    config.rules.allowRepeatSubjectWithNewWork
  ) {
    return {
      category: "group",
      confidence: hasStrongSubject ? "high" : "medium",
      title: `Related submissions for ${subjectLabel} (${members.length} submissions)`,
      reasoning: `Same artist "${subjectLabel}" submitting new material (${newWorks.slice(0, 2).join(", ")}) with no conflicting artist identities.`,
      recommendedAction:
        "Review together as a returning artist with new works, or squash if only one entry should stay active.",
    }
  }

  if ((hasStrongSubject || hasSharedName) && !config.rules.allowRepeatSubjectWithNewWork) {
    return {
      category: "collision",
      confidence: hasStrongSubject ? "high" : "medium",
      title: `Repeat submission for ${subjectLabel} (${members.length} submissions)`,
      reasoning: `Matched on artist "${subjectLabel}" and project rules disallow multiple submissions per subject.`,
      recommendedAction: `Squash all ${members.length} entries into one canonical submission.`,
    }
  }

  if (hasStrongSubject || hasSharedName) {
    return {
      category: "group",
      confidence: hasStrongSubject ? "high" : "medium",
      title: `Related submissions for ${subjectLabel} (${members.length} submissions)`,
      reasoning: hasStrongSubject
        ? `Matched on strong subject identifier across ${members.length} submissions.`
        : `All ${members.length} submissions share the artist name "${subjectLabel}" with no conflicting identity signals.`,
      recommendedAction: `Squash all ${members.length} entries into one if duplicates, or keep grouped for context.`,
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

  if (hasSharedWorkTitle) {
    return {
      category: "group",
      confidence: "low",
      title: `Matching work title across ${members.length} submissions`,
      reasoning: "Submissions share a work title without matching artist identity.",
      recommendedAction: "Check whether these entries are related before squashing.",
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

  const enrichedEvidence = [...evidence]
  const conflict = detectIdentityConflicts(members)
  if (
    conflict.hasConflict &&
    conflict.summary &&
    !enrichedEvidence.some((e) => e.kind === "conflicting_identities")
  ) {
    enrichedEvidence.push({
      kind: "conflicting_identities",
      fieldPath: conflict.fieldPath,
      value: conflict.summary,
      submissionIds: members.map((m) => m.id),
    })
  }

  const { repeatedWorks, newWorks } = computeWorksDiff(members)
  const baseline = classifyClusterBaseline(
    members,
    enrichedEvidence,
    repeatedWorks,
    newWorks,
    config,
  )

  return {
    clusterId,
    submissionIds: members.map((m) => m.id),
    submissions: members.map((m) => ({
      id: m.id,
      label: displayLabelForProjection(m),
      submittedAt: m.submittedAt,
    })),
    evidence: enrichedEvidence,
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
            displayValue: safeDisplayValue(role, item.raw, item.normalized, 200),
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
          preview: redactPiiInText(item.raw).trim().slice(0, 140),
          ids: [proj.id],
        })
      }
    }
  }

  // Keep buckets > MAX_CLUSTER_FANOUT in Union-Find so one global squash covers every member,
  // while capping the evidence preview list and emitting a mass_shared_value signal.
  const massEvidenceByBucket = new Map<string, TriageEvidence>()
  for (const [bucketKey, bucket] of buckets.entries()) {
    if (bucket.ids.length > MAX_CLUSTER_FANOUT) {
      massEvidenceByBucket.set(bucketKey, {
        kind: "mass_shared_value",
        fieldPath: bucket.fieldPath,
        value: `${bucket.displayValue} (${bucket.ids.length} submissions)`,
        submissionIds: bucket.ids.slice(0, 25),
      })
    }
  }

  // Primary union-find over strong_id, profile_url, work_url, subject_name, identical content,
  // copy-pasted bios, handle-to-name matches, and bio artist mentions.
  // Every submission belongs to at most ONE cluster so curators never face split squash cards.
  const uf = new UnionFind()
  const clusterRoles = new Set<TriageEvidence["kind"]>([
    "shared_strong_id",
    "shared_profile_url",
    "shared_work_url",
    "shared_subject_name",
  ])

  for (const bucket of buckets.values()) {
    if (bucket.ids.length < 2) continue
    if (clusterRoles.has(bucket.kind)) {
      const first = bucket.ids[0]
      for (let i = 1; i < bucket.ids.length; i++) {
        uf.union(first, bucket.ids[i])
      }
      continue
    }
    if (bucket.kind === "shared_work_title" && bucket.normalized.length >= 6) {
      const first = bucket.ids[0]
      for (let i = 1; i < bucket.ids.length; i++) {
        uf.union(first, bucket.ids[i])
      }
      continue
    }
    if (bucket.kind === "shared_submitter" && !config.rules.allowRepresentativeMultipleSubjects) {
      const first = bucket.ids[0]
      for (let i = 1; i < bucket.ids.length; i++) {
        const projFirst = projById.get(first)
        const projOther = projById.get(bucket.ids[i])
        if (projFirst && projOther && !distinctStrongIdentity(projFirst, projOther)) {
          uf.union(first, bucket.ids[i])
        }
      }
    }
  }

  for (const ids of contentBuckets.values()) {
    if (ids.length < 2) continue
    const first = ids[0]
    for (let i = 1; i < ids.length; i++) {
      uf.union(first, ids[i])
    }
  }

  // Unify identical copy-pasted free_text bios (>= 60 chars).
  for (const [normalizedText, ft] of freeTextBuckets.entries()) {
    if (normalizedText.length < 60 || ft.ids.length < 2) continue
    const first = ft.ids[0]
    for (let i = 1; i < ft.ids.length; i++) {
      uf.union(first, ft.ids[i])
    }
  }

  // Bridge profile handle cores (e.g. instagram.com/didibofficial -> "didib") to subject_name buckets.
  const subjectBucketByKey = new Map<string, InvertedBucket>()
  for (const bucket of buckets.values()) {
    if (bucket.kind === "shared_subject_name" && bucket.normalized.length >= 4) {
      subjectBucketByKey.set(bucket.normalized, bucket)
    }
  }

  for (const proj of projections) {
    for (const profile of proj.valuesByRole.profile_url) {
      const core = profileHandleCore(profile.normalized)
      if (core.length < 4) continue
      const matchedSubject = subjectBucketByKey.get(core)
      if (matchedSubject) {
        uf.union(matchedSubject.ids[0], proj.id)
      }
    }
  }

  // Sweep fan-named submissions whose bio/free_text explicitly mentions an active burst artist name.
  const bioMentionEvidence: Array<{ ids: string[]; evidence: TriageEvidence }> = []
  for (const bucket of subjectBucketByKey.values()) {
    if (bucket.ids.length < config.rules.burstThreshold) continue
    const phrase = normalizeName(bucket.displayValue)
    if (phrase.length < 4) continue
    const escaped = phrase.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
    const mentionRe = new RegExp(`(?:^| )${escaped}(?: |$)`)
    const mentionedIds: string[] = []
    for (const proj of projections) {
      if (uf.find(proj.id) === uf.find(bucket.ids[0])) continue
      const hasMention = proj.valuesByRole.free_text.some((ft) => mentionRe.test(normalizeName(ft.raw)))
      if (hasMention) {
        uf.union(bucket.ids[0], proj.id)
        mentionedIds.push(proj.id)
      }
    }
    if (mentionedIds.length > 0) {
      bioMentionEvidence.push({
        ids: mentionedIds,
        evidence: {
          kind: "shared_subject_name",
          fieldPath: "bio",
          value: `Mentions "${bucket.displayValue}"`,
          submissionIds: mentionedIds.slice(0, 25),
        },
      })
    }
  }

  // Burst detection over submitter / strong_id / profile_url / subject_name buckets with timestamps.
  const burstWindowsMs = config.rules.burstWindowMinutes * 60_000
  const burstThreshold = config.rules.burstThreshold
  const burstGroups: Array<{ ids: string[]; evidence: TriageEvidence }> = []

  for (const bucket of buckets.values()) {
    if (bucket.ids.length < burstThreshold) continue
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
          submissionIds: burstIds.slice(0, 25),
        },
      })
    }
  }

  // Collect unified connected components (>= 2 members).
  const components = new Map<string, string[]>()
  for (const proj of projections) {
    const root = uf.find(proj.id)
    const list = components.get(root) ?? []
    list.push(proj.id)
    components.set(root, list)
  }

  const clusters: CandidateCluster[] = []

  for (const memberIds of components.values()) {
    if (memberIds.length < 2) continue
    const memberSet = new Set(memberIds)

    const evidence: TriageEvidence[] = []
    for (const [bucketKey, bucket] of buckets.entries()) {
      const matching = bucket.ids.filter((id) => memberSet.has(id))
      if (matching.length >= 2) {
        const massEv = massEvidenceByBucket.get(bucketKey)
        if (massEv) {
          evidence.push(massEv)
        } else {
          evidence.push({
            kind: bucket.kind,
            fieldPath: bucket.fieldPath,
            value: bucket.displayValue,
            submissionIds: matching.slice(0, 25),
          })
        }
      }
    }
    for (const bm of bioMentionEvidence) {
      if (bm.ids.some((id) => memberSet.has(id))) {
        evidence.push(bm.evidence)
      }
    }
    for (const ft of freeTextBuckets.values()) {
      const matching = ft.ids.filter((id) => memberSet.has(id))
      if (matching.length >= 2) {
        evidence.push({
          kind: "identical_content",
          fieldPath: ft.fieldPath,
          value: ft.preview,
          submissionIds: matching.slice(0, 25),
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
          submissionIds: matching.slice(0, 25),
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
        `cluster:${computeFindingFingerprint("collision", memberIds)}`,
        memberIds,
        projById,
        evidence,
        config,
      ),
    )
  }

  return clusters
}

export function buildSubmissionLabels(
  submissions: TriageSubmissionInput[],
  config: SubmissionTriageConfig,
): Record<string, string> {
  const projections = projectSubmissions(submissions, config)
  const labels: Record<string, string> = {}
  for (const proj of projections) {
    labels[proj.id] = displayLabelForProjection(proj)
  }
  return labels
}
