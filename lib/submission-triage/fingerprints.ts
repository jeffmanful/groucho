import { createHash } from "node:crypto"
import type {
  TriageCategory,
  TriageEvidence,
} from "@/lib/submission-triage/types"
import { TRIAGE_CATEGORIES } from "@/lib/submission-triage/types"

export function computeFindingFingerprint(
  category: TriageCategory,
  submissionIds: string[],
): string {
  const canonicalIds = [...new Set(submissionIds.map((id) => id.trim()).filter(Boolean))].sort()
  return createHash("sha256")
    .update(`${category}:${canonicalIds.join(",")}`)
    .digest("hex")
    .slice(0, 24)
}

export function computePairFingerprint(
  category: TriageCategory,
  idA: string,
  idB: string,
): string {
  const pair = [idA.trim(), idB.trim()].sort()
  return createHash("sha256")
    .update(`${category}:pair:${pair[0]}:${pair[1]}`)
    .digest("hex")
    .slice(0, 24)
}

export function computeEvidenceSignature(evidence: TriageEvidence[]): string {
  const items = [...new Set(evidence.map((e) => `${e.kind}:${e.value}`))].sort()
  return createHash("sha256").update(items.join("|")).digest("hex").slice(0, 24)
}

export type TriageDismissalInput = {
  fingerprint: string
  category: TriageCategory
  submissionIds: string[]
  evidenceSignature: string | null
  reason: string | null
  actorId: string | null
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value)
}

export function parseDismissalInput(
  raw: unknown,
): { ok: true; value: TriageDismissalInput } | { ok: false; error: string } {
  if (!isPlainRecord(raw)) {
    return { ok: false, error: "Request body must be a JSON object." }
  }
  const category = raw.category
  if (
    typeof category !== "string" ||
    !(TRIAGE_CATEGORIES as readonly string[]).includes(category)
  ) {
    return { ok: false, error: "category must be collision, group, or possible_spam." }
  }
  if (!Array.isArray(raw.submissionIds) || raw.submissionIds.length === 0 || raw.submissionIds.length > 200) {
    return { ok: false, error: "submissionIds must contain between 1 and 200 IDs." }
  }
  const submissionIds = [
    ...new Set(
      raw.submissionIds
        .filter((id): id is string => typeof id === "string" && id.trim().length > 0)
        .map((id) => id.trim().slice(0, 128)),
    ),
  ].sort()
  if (submissionIds.length === 0) {
    return { ok: false, error: "submissionIds must contain valid string IDs." }
  }

  const fingerprint =
    typeof raw.fingerprint === "string" && raw.fingerprint.trim()
      ? raw.fingerprint.trim().slice(0, 128)
      : computeFindingFingerprint(category as TriageCategory, submissionIds)

  let reason: string | null = null
  if (raw.reason !== undefined && raw.reason !== null) {
    if (typeof raw.reason !== "string" || raw.reason.length > 500) {
      return { ok: false, error: "reason must be a string up to 500 characters." }
    }
    reason = raw.reason.trim() || null
  }

  let actorId: string | null = null
  if (raw.actorId !== undefined && raw.actorId !== null) {
    if (typeof raw.actorId !== "string" || raw.actorId.length > 128) {
      return { ok: false, error: "actorId must be a string up to 128 characters." }
    }
    actorId = raw.actorId.trim() || null
  }

  const evidenceSignature =
    typeof raw.evidenceSignature === "string" && raw.evidenceSignature.trim()
      ? raw.evidenceSignature.trim().slice(0, 128)
      : null

  return {
    ok: true,
    value: {
      fingerprint,
      category: category as TriageCategory,
      submissionIds,
      evidenceSignature,
      reason,
      actorId,
    },
  }
}
