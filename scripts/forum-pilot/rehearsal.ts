import { randomUUID } from "node:crypto"
import { invitationAllowsStart, invitationCredentials, type ResolvedApplicationInvitation } from "../../lib/application-invitations"
import { parseApplicantIdentity, type ApplicantIdentity } from "../../lib/applicant-identity"
import { planWave, type Candidate } from "../../lib/forum-wave"

const synthetic: Candidate[] = [
  { email: "ada@example.invalid", audience: "community", eligible: true },
  { email: "Nia@example.invalid", audience: "artist", eligible: true },
  { email: " ADA@example.invalid ", audience: "community", eligible: true },
  { email: "skip@example.invalid", audience: "artist", eligible: false },
  { email: "invalid", audience: "community", eligible: true },
]
type Entry = ResolvedApplicationInvitation & {
  token: string; revoked: boolean; applicant?: ApplicantIdentity; complete?: boolean
}

// Process lifetime only. This sandbox never accepts real recipient input.
export class Rehearsal {
  readonly plan = planWave(synthetic)
  readonly entries = new Map<string,Entry>()

  issue() {
    for (const recipient of this.plan.recipients) {
      if (this.entries.has(recipient.email)) continue
      this.entries.set(recipient.email, { ...recipient, ...invitationCredentials(), name: null,
        revoked: false, id: randomUUID(), sessionId: randomUUID() })
    }
  }
  change(id: string, action: string) {
    const entry = [...this.entries.values()].find(e => e.id === id)
    if (!entry) return false
    if (action === "revoke") entry.revoked = true
    else if (action === "expire") entry.expiresAt = new Date(0).toISOString()
    else if (action === "replace") {
      this.entries.delete(entry.email)
      this.issue()
    } else return false
    return true
  }
  resolve(token: unknown) {
    return [...this.entries.values()].find(e => e.token === token && !e.revoked && Date.parse(e.expiresAt) > Date.now())
  }
  session(sessionId: string, action: string, body: Record<string,unknown>) {
    const entry = [...this.entries.values()].find(e => e.sessionId === sessionId)
    if (!entry || !this.resolve(entry.token)) return null
    if (action === "start") {
      const parsed = parseApplicantIdentity(body.applicant)
      if (entry.token !== body.invitationToken || !parsed.ok || !parsed.value ||
        !invitationAllowsStart(entry,sessionId,parsed.value)) return null
      entry.applicant ??= parsed.value
    }
    if (!entry.applicant) return null
    if (action === "messages") entry.complete = true
    return { projectType:"gatekeeper", id:entry.id, clientSessionKey:entry.sessionId, applicant:entry.applicant,
      status:entry.complete ? "passed" : "active",
      message:entry.complete ? "Rehearsal complete. No application was sent and no membership was granted."
        : "Test question · What music would you like to share with the Forum?" }
  }
}
