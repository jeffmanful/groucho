"use client"

import { useState } from "react"
import { ArrowRight, Layers, Lock, Mail, MessageSquare, ShieldCheck } from "lucide-react"
import styles from "./colors-visual-guides.module.css"

type GuideTab = "website" | "forum" | "compare"

type FlowStep = {
  id: string
  stepNumber: number
  actor: string
  title: string
  caption: string
  explanation: string
  staysInColors: string
  sentToGroucho: string
  endpoints: Array<{ label: string; href: string }>
  sdkHint: string
}

const WEBSITE_STEPS: FlowStep[] = [
  {
    id: "web-1",
    stepNumber: 1,
    actor: "COLORS Site & DB",
    title: "Artist submits on website",
    caption: "COLORS collects the submission form and keeps full rows + email in its own database.",
    explanation:
      "Artists submit their name, city, bio, social handles, track links, avatar, and contact email directly into COLORS. Nothing changes in the public submission form, and COLORS remains the permanent owner of all artist contact emails.",
    staysInColors: "Real email address, avatar_url, approval flags, editorial notes, full tracks list.",
    sentToGroucho: "Nothing yet (or optional schema discovery once via /discover).",
    endpoints: [{ label: "POST /v1/submissions/triage/discover", href: "#triage-discover" }],
    sdkHint: "No public keys needed on the COLORS website submission form.",
  },
  {
    id: "web-2",
    stepNumber: 2,
    actor: "Admin Relay + SDK",
    title: "Hash emails & relay batch",
    caption: "prepareSubmissionsForTriage() hashes emails; createGrouchoTriageRelay guards the API key.",
    explanation:
      "When an editor opens colors-admin, useSubmissionTriage hydrates the latest run from GET /runs?limit=1 or sends pending rows through prepareSubmissionsForTriage()—replacing emails with deterministic hashed:<16-hex> tokens before createGrouchoTriageRelay attaches the submissions key server-side.",
    staysInColors: "Plaintext emails & admin session cookies (never forwarded to Groucho).",
    sentToGroucho: "Submission IDs, artist names, handles, track URLs, timestamps, hashed email token.",
    endpoints: [
      { label: "GET /v1/submissions/triage/runs", href: "#triage-runs-get" },
      { label: "POST /v1/submissions/triage/analyze", href: "#triage-analyze" },
    ],
    sdkHint: "prepareSubmissionsForTriage(rows) + createGrouchoTriageRelay({ authorize })",
  },
  {
    id: "web-3",
    stepNumber: 3,
    actor: "Groucho Engine",
    title: "Cluster duplicates & spam",
    caption: "One cluster per artist (Didi B ×32, duplicates, returning groups) + clean queue.",
    explanation:
      "Groucho unifies matching handles, Spotify/Apple/YouTube track IDs, case/spacing artist variants, copy-pasted bios, and fan-named bio mentions into a single cluster per campaign—returning artist-first labels and PII-free cleanedQueue.",
    staysInColors: "Untouched typed database rows.",
    sentToGroucho: "Stored run summary contains IDs, artist labels, redacted evidence, and cleanedQueue only.",
    endpoints: [{ label: "POST /v1/submissions/triage/analyze", href: "#triage-analyze" }],
    sdkHint: "Result includes collisions, groups, possibleSpam, submissionLabels, and cleanedQueue.",
  },
  {
    id: "web-4",
    stepNumber: 4,
    actor: "Curator in UI",
    title: "1-click squash, flag, or note",
    caption: "TriageFindingsPanel squashes 30+ campaign entries into 1 primary artist row.",
    explanation:
      "Curators inspect artist-named findings in <TriageFindingsPanel /> and click Squash all into [Artist Name], Flag, Add note, or Dismiss. Groucho persists the decision and immediately returns recalculated submissionStatuses.",
    staysInColors: "Editorial inbox UI and approval workflow.",
    sentToGroucho: "primarySubmissionId, targetSubmissionIds, flag, and curator note.",
    endpoints: [
      { label: "POST /v1/submissions/triage/actions", href: "#triage-actions-post" },
      { label: "POST /v1/submissions/triage/dismissals", href: "#triage-dismissals-post" },
    ],
    sdkHint: "<TriageOverviewBar /> + <TriageFindingsPanel /> via useSubmissionTriage()",
  },
  {
    id: "web-5",
    stepNumber: 5,
    actor: "colors-admin Queue",
    title: "Render clean queue & email artists",
    caption: "applyTriageToSubmissions() keeps real emails on kept & squashed rows for outreach.",
    explanation:
      "Your dashboard joins Groucho statuses back onto COLORS's typed rows via applyTriageToSubmissions(). Squashed duplicates collapse cleanly while <TriageRowBadge /> surfaces 'Kept (+N squashed)' and spam flags—with real artist emails ready for outreach.",
    staysInColors: "mailto / CRM outreach using real emails across kept and squashedRows.",
    sentToGroucho: "Undo or edit notes later via PATCH/DELETE /actions/{actionId}.",
    endpoints: [
      { label: "PATCH /v1/submissions/triage/actions/{actionId}", href: "#triage-actions-patch" },
      { label: "DELETE /v1/submissions/triage/actions/{actionId}", href: "#triage-actions-delete" },
    ],
    sdkHint: "applyTriageToSubmissions(rows, state) -> { visibleRows, hiddenRows, byId }",
  },
]

const FORUM_STEPS: FlowStep[] = [
  {
    id: "forum-1",
    stepNumber: 1,
    actor: "Forum /apply + Auth",
    title: "Invitation & structured intake",
    caption: "Private invite binds audience (Community or Artist); intake form gathers details.",
    explanation:
      "A COLORS admin creates an invitation link. When the applicant opens /apply, the Forum exchanges the invite token for an HTTP-only cookie locking their email, session ID, and audience, and collects city, age, optional artist name, social links, and music links.",
    staysInColors: "Invitation delivery and Forum account creation.",
    sentToGroucho: "sessionId, applicant.email, invitationToken, and applicant.details or applicant.artist.",
    endpoints: [{ label: "POST /v1/sessions/{sessionId}/start", href: "#sessions-start" }],
    sdkHint: "<GrouchoProvider><GatekeeperV2 intakeMode=\"artist\" /></GrouchoProvider>",
  },
  {
    id: "forum-2",
    stepNumber: 2,
    actor: "Applicant Relay",
    title: "Live qualifying conversation",
    caption: "GatekeeperV2 relays turns using a conversations-scoped API key.",
    explanation:
      "Each turn flows through createGrouchoApplicantRelay to POST /v1/sessions/{sessionId}/messages. Demographic age and streaming links remain stored for reviewers and are excluded from model prompts, while rich interactions support structured follow-ups.",
    staysInColors: "Host session wrapper & navigation chrome.",
    sentToGroucho: "Applicant message text, interaction answers, and connection signals from server headers.",
    endpoints: [{ label: "POST /v1/sessions/{sessionId}/messages", href: "#sessions-messages" }],
    sdkHint: "createGrouchoApplicantRelay({ apiKey: GROUCHO_CONVERSATIONS_KEY })",
  },
  {
    id: "forum-3",
    stepNumber: 3,
    actor: "Groucho Async Job",
    title: "Neutral finish & private report",
    caption: "Browser receives neutral 'completed'; async job builds ReviewerReport + score.",
    explanation:
      "When the conversation wraps up, the applicant sees a neutral completion message (no scores or promises leak). In the background, Groucho computes the evidence-linked Reviewer Report, advisory recommendation, and suitability score.",
    staysInColors: "Neutral applicant confirmation screen.",
    sentToGroucho: "Private report stored under project access (hidden from conversations keys).",
    endpoints: [{ label: "GET /v1/sessions/{sessionId}", href: "#sessions-get" }],
    sdkHint: "Applicant relay allowlist strips private report/score fields automatically.",
  },
  {
    id: "forum-4",
    stepNumber: 4,
    actor: "COLORS Reviewer",
    title: "Human review & decision",
    caption: "Reviewers inspect transcripts and approve/decline via applications key or admin.",
    explanation:
      "COLORS reviewers read the Reviewer Report via GET /v1/applications/{sessionId} (using a server-only applications key) or Groucho Admin, then record Approve or Decline (with decline reason, optional correction, or cohort placement).",
    staysInColors: "Internal editorial rubric and reviewer identity.",
    sentToGroucho: "decision, reviewer email/name, reason, or cohort allocation.",
    endpoints: [
      { label: "GET /v1/applications", href: "#applications-list" },
      { label: "POST /v1/applications/{sessionId}/decision", href: "#applications-decide" },
      { label: "POST /v1/cohorts/{cohortId}/members", href: "#cohorts-add-members" },
    ],
    sdkHint: "createServerClient({ apiKey: GROUCHO_APPLICATIONS_KEY })",
  },
  {
    id: "forum-5",
    stepNumber: 5,
    actor: "Webhooks & Fulfilment",
    title: "Signed webhooks & Forum access",
    caption: "Groucho emits application.decided + accessSecret; Forum grants membership.",
    explanation:
      "Groucho sends signed webhooks (application.completed, application.decided, application.allocated) to COLORS. Your app verifies the HMAC signature, grants Forum access using the issued accessSecret, emails the member, and optionally reports post-decision outcomes.",
    staysInColors: "Forum membership tables, onboarding emails, and community access.",
    sentToGroucho: "POST /access email capture verification and POST /outcomes tracking.",
    endpoints: [
      { label: "POST /v1/sessions/{sessionId}/access", href: "#sessions-access" },
      { label: "POST /v1/applications/{sessionId}/outcomes", href: "#applications-outcomes" },
    ],
    sdkHint: "Verify raw-body HMAC signatures on webhook events before granting membership.",
  },
]

const COMPARISON_ROWS: Array<{
  dimension: string
  website: string
  forum: string
}> = [
  {
    dimension: "Product surface",
    website: "Existing COLORS website submission form + colors-admin triage table",
    forum: "Embedded conversational intake (/apply via GatekeeperV2) + review workspace",
  },
  {
    dimension: "API key scope",
    website: "submissions (admin triage routes only)",
    forum: "conversations (applicant chat) + applications (server-only reviewer decisions & cohorts)",
  },
  {
    dimension: "SDK server helper",
    website: "createGrouchoTriageRelay (behind your admin auth gate)",
    forum: "createGrouchoApplicantRelay (cookie-bound applicant proxy) + createServerClient",
  },
  {
    dimension: "Email & PII handling",
    website: "COLORS keeps all real emails; prepareSubmissionsForTriage hashes emails before transit",
    forum: "Captured once at session start/access; age & streaming links omitted from model prompts",
  },
  {
    dimension: "What AI produces",
    website: "Cluster explanations across duplicates, returning groups & coordinated spam campaigns",
    forum: "Conversational follow-ups + private evidence-linked ReviewerReport (advisory only)",
  },
  {
    dimension: "Human decision & UI",
    website: "1-click Squash / Flag / Note via TriageOverviewBar, TriageFindingsPanel & TriageRowBadge",
    forum: "Approve / Decline / Correct / Cohort placement in Groucho Admin or via applications API",
  },
]

export function ColorsVisualGuides() {
  const [activeTab, setActiveTab] = useState<GuideTab>("website")
  const [websiteStepId, setWebsiteStepId] = useState(WEBSITE_STEPS[2].id)
  const [forumStepId, setForumStepId] = useState(FORUM_STEPS[2].id)

  const currentSteps = activeTab === "website" ? WEBSITE_STEPS : FORUM_STEPS
  const selectedId = activeTab === "website" ? websiteStepId : forumStepId
  const activeStep = currentSteps.find((s) => s.id === selectedId) ?? currentSteps[0]

  function selectStep(id: string) {
    if (activeTab === "website") setWebsiteStepId(id)
    else setForumStepId(id)
  }

  return (
    <section id="visual-guides" className={styles.wrapper} aria-label="COLORS visual integration guides">
      <div className={styles.topRow}>
        <div>
          <h2 className={styles.title}>How COLORS uses Groucho (Visual Guides)</h2>
          <p className={styles.lead}>
            Two separate API surfaces power COLORS: <strong>Website Submissions</strong> clean up
            spam &amp; duplicates in your editorial queue, while <strong>Forum Submissions</strong>{" "}
            run guided applicant conversations and private reviewer reports.
          </p>
        </div>

        <div className={styles.tablist} role="tablist" aria-label="Choose COLORS integration workflow">
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "website"}
            className={activeTab === "website" ? styles.tabActive : styles.tab}
            onClick={() => setActiveTab("website")}
          >
            Website Submissions
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "forum"}
            className={activeTab === "forum" ? styles.tabActive : styles.tab}
            onClick={() => setActiveTab("forum")}
          >
            Forum Submissions
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "compare"}
            className={activeTab === "compare" ? styles.tabActive : styles.tab}
            onClick={() => setActiveTab("compare")}
          >
            Compare Side-by-Side
          </button>
        </div>
      </div>

      {activeTab === "compare" ? (
        <div className={styles.surfaceCard}>
          <div className={styles.flowHeader}>
            <p className={styles.flowSummary}>
              Each surface uses its own isolated API key scope so browser relays, triage dashboards,
              and reviewer decision endpoints can never cross privilege boundaries.
            </p>
          </div>
          <div className={styles.compareTableWrap}>
            <table className={styles.compareTable}>
              <thead>
                <tr>
                  <th>Dimension</th>
                  <th>COLORS Website Submissions</th>
                  <th>COLORS Forum Submissions</th>
                </tr>
              </thead>
              <tbody>
                {COMPARISON_ROWS.map((row) => (
                  <tr key={row.dimension}>
                    <td>
                      <strong>{row.dimension}</strong>
                    </td>
                    <td>{row.website}</td>
                    <td>{row.forum}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        <div className={styles.surfaceCard}>
          <div className={styles.flowHeader}>
            <p className={styles.flowSummary}>
              {activeTab === "website"
                ? "Batch triage for the COLORS website queue — click any step to inspect the API call, email boundary, and admin UI preview."
                : "Conversational intake for COLORS Forum — click any step to inspect the session flow, reviewer report boundary, and webhooks."}
            </p>
            <span className={styles.scopePill}>
              {activeTab === "website" ? (
                <>
                  <Layers size={13} strokeWidth={1.75} aria-hidden="true" />
                  scope: submissions
                </>
              ) : (
                <>
                  <MessageSquare size={13} strokeWidth={1.75} aria-hidden="true" />
                  scopes: conversations + applications
                </>
              )}
            </span>
          </div>

          <div className={styles.stepRail} role="list">
            {currentSteps.map((step) => {
              const isSelected = step.id === activeStep.id
              return (
                <button
                  key={step.id}
                  type="button"
                  role="listitem"
                  aria-current={isSelected ? "step" : undefined}
                  className={isSelected ? styles.stepBtnActive : styles.stepBtn}
                  onClick={() => selectStep(step.id)}
                >
                  <div className={styles.stepMeta}>
                    <span className={styles.stepNumber}>{step.stepNumber}</span>
                    <span className={styles.stepActor}>{step.actor}</span>
                  </div>
                  <div className={styles.stepTitle}>{step.title}</div>
                  <div className={styles.stepCaption}>{step.caption}</div>
                </button>
              )
            })}
          </div>

          <div className={styles.inspector}>
            <div className={styles.inspectorDetails}>
              <h3 className={styles.inspectorHeading}>
                Step {activeStep.stepNumber}: {activeStep.title}
              </h3>
              <p className={styles.inspectorBody}>{activeStep.explanation}</p>

              <div className={styles.boundaryGrid}>
                <div className={styles.boundaryCard}>
                  <span className={styles.boundaryLabel}>
                    <Lock size={11} strokeWidth={2} style={{ verticalAlign: "-1px", marginRight: 4 }} aria-hidden="true" />
                    Stays in COLORS
                  </span>
                  <span className={styles.boundaryValue}>{activeStep.staysInColors}</span>
                </div>
                <div className={styles.boundaryCard}>
                  <span className={styles.boundaryLabel}>
                    <ShieldCheck size={11} strokeWidth={2} style={{ verticalAlign: "-1px", marginRight: 4 }} aria-hidden="true" />
                    Sent to / stored in Groucho
                  </span>
                  <span className={styles.boundaryValue}>{activeStep.sentToGroucho}</span>
                </div>
              </div>

              <div className={styles.endpointLinks}>
                {activeStep.endpoints.map((ep) => (
                  <a key={ep.href + ep.label} href={ep.href} className={styles.endpointLink}>
                    {ep.label}
                    <ArrowRight size={12} strokeWidth={1.75} aria-hidden="true" />
                  </a>
                ))}
              </div>

              <p className={styles.flowSummary}>
                <strong>SDK helper:</strong> <code>{activeStep.sdkHint}</code>
              </p>
            </div>

            <div className={styles.previewPane}>
              <div className={styles.previewLabel}>
                <span>
                  {activeTab === "website" ? "colors-admin UI preview" : "Forum & Reviewer UI preview"}
                </span>
                <span className={styles.badgeNeutral}>Synthetic preview</span>
              </div>

              {activeTab === "website" ? (
                <>
                  <div className={styles.miniBar}>
                    <span className={styles.miniStat}>
                      <strong>18</strong> / 50 active
                    </span>
                    <span className={styles.miniStat}>
                      <strong>32</strong> squashed
                    </span>
                    <span className={styles.miniStat}>
                      <strong>1</strong> open finding
                    </span>
                  </div>

                  <div className={styles.miniCard}>
                    <div className={styles.miniRow}>
                      <strong>Possible spam around Artist One (8 submissions)</strong>
                      <span className={styles.badgeWarn}>High</span>
                    </div>
                    <div className={styles.miniBar}>
                      <span className={styles.miniStat}>Artist One ×7</span>
                      <span className={styles.miniStat}>Fan Rep #104</span>
                    </div>
                    <div className={styles.miniRow}>
                      <span style={{ fontSize: 12, color: "var(--text-secondary)" }}>
                        1-click global squash keeps Artist One&apos;s canonical row
                      </span>
                      <span className={styles.badgeOk}>Squash all 8</span>
                    </div>
                  </div>

                  <div className={styles.miniCard}>
                    <div className={styles.miniRow}>
                      <div>
                        <strong>Artist One</strong>
                        <div style={{ fontSize: 11.5, color: "var(--text-muted)" }}>
                          <Mail size={11} style={{ verticalAlign: "-1px", marginRight: 4 }} aria-hidden="true" />
                          artistone@example.test (owned by COLORS)
                        </div>
                      </div>
                      <span className={styles.badgeOk}>Kept (+7 squashed)</span>
                    </div>
                  </div>
                </>
              ) : (
                <>
                  <div className={styles.miniCard}>
                    <div className={styles.miniRow}>
                      <strong>Forum /apply · GatekeeperV2</strong>
                      <span className={styles.badgeNeutral}>Artist intake</span>
                    </div>
                    <div className={styles.chatBubbleBot}>
                      Tell me about what you&apos;re creating right now and what you hope to
                      share with other artists in the Forum.
                    </div>
                    <div className={styles.chatBubbleUser}>
                      I produce analog synth sets in Lagos and want feedback on live spatial mixes.
                    </div>
                    <div className={styles.miniRow}>
                      <span style={{ fontSize: 11.5, color: "var(--text-muted)" }}>
                        Applicant screen stays neutral
                      </span>
                      <span className={styles.badgeOk}>Completed</span>
                    </div>
                  </div>

                  <div className={styles.miniCard}>
                    <div className={styles.miniRow}>
                      <strong>Private Reviewer Report</strong>
                      <span className={styles.badgeOk}>Advisory: Recommend</span>
                    </div>
                    <div style={{ fontSize: 12, color: "var(--text-secondary)", lineHeight: 1.45 }}>
                      Specific practice grounded in live spatial audio collaboration. Human reviewer
                      decides &amp; triggers <code>application.decided</code> webhook.
                    </div>
                  </div>
                </>
              )}
            </div>
          </div>
        </div>
      )}
    </section>
  )
}
