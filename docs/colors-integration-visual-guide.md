# COLORS integration visual guide (Website & Forum)

Reviewed against repository source on 9 December 2026. Interactive visual diagrams are also live inside the web docs portal at `/docs#visual-guides`.

COLORS integrates two isolated Groucho surfaces:
1. **COLORS Website Submissions** (`submissions` scope) — cleans up spam campaigns, duplicate submissions, and returning-artist groups in `colors-admin` while keeping real artist emails exclusively inside COLORS.
2. **COLORS Forum Submissions** (`conversations` + `applications` scopes) — powers conversational intake on `/apply`, asynchronous Reviewer Reports, human review decisions, and signed webhook fulfilment.

---

## 1. COLORS Website Submissions (Triage & Spam Cleanup)

```mermaid
flowchart LR
  A["Artist submits on COLORS website"] --> B["COLORS DB stores full row + real email"]
  B --> C["SDK: prepareSubmissionsForTriage() hashes email -> hashed:token"]
  C --> D["colors-admin relay: createGrouchoTriageRelay (submissions key)"]
  D --> E["Groucho: POST /v1/submissions/triage/analyze"]
  E --> F["1 cluster per artist + cleanedQueue (no raw emails stored)"]
  F --> G["Curator UI: TriageFindingsPanel (1-click Squash / Flag / Note)"]
  G --> H["Groucho: POST /v1/submissions/triage/actions"]
  H --> I["SDK: applyTriageToSubmissions() joins statuses onto COLORS rows"]
  I --> J["COLORS keeps real emails on kept & squashedRows for outreach"]
```

### Sequence flow & email privacy boundary

```mermaid
sequenceDiagram
  autonumber
  participant CDB as COLORS DB & Admin UI
  participant Relay as colors-admin Relay
  participant Groucho as Groucho /v1/submissions/triage
  participant AI as LLM Cluster Review

  Note over CDB: Full row + real email stay in COLORS DB
  CDB->>CDB: prepareSubmissionsForTriage() hashes emails locally
  CDB->>Relay: POST /analyze (hashed email tokens, artist names, handles, track URLs)
  Relay->>Groucho: Forward with Bearer gk_... (submissions scope)
  Groucho->>AI: Redacted cluster projections (no raw emails/phones)
  AI-->>Groucho: Unified findings + reasoning
  Groucho-->>CDB: Artist-labeled findings + cleanedQueue (PII-free)
  CDB->>Groucho: POST /actions (squash 30+ entries into primary ID)
  Groucho-->>CDB: Updated submissionStatuses
  CDB->>CDB: applyTriageToSubmissions() -> Kept + squashedRows with real emails intact
```

---

## 2. COLORS Forum Submissions (Conversational Gatekeeper)

```mermaid
flowchart LR
  A["Admin issues private invite (Community or Artist)"] --> B["Forum /apply swaps token for HTTP-only cookie"]
  B --> C["ApplicantIntakeForm / ArtistIntakeForm collects details"]
  C --> D["GatekeeperV2 calls /v1/sessions/{id}/start & /messages"]
  D --> E["createGrouchoApplicantRelay (conversations key)"]
  E --> F["Neutral completion returned to browser"]
  E --> G["Async job builds private ReviewerReport + score"]
  G --> H["COLORS Reviewer decides via /v1/applications (applications key)"]
  H --> I["Signed webhooks: application.decided + accessSecret"]
  I --> J["COLORS grants Forum access & sends emails"]
```

### Scope & privacy split

```mermaid
sequenceDiagram
  autonumber
  participant App as Applicant (/apply)
  participant FProxy as Forum Applicant Relay
  participant Sessions as Groucho /v1/sessions
  participant Apps as Groucho /v1/applications
  participant ForumSrv as COLORS Reviewer / Fulfilment

  App->>FProxy: Turn messages (conversations cookie)
  FProxy->>Sessions: POST /start & /messages (conversations key)
  Sessions-->>FProxy: Next prompt -> neutral "completed" (never leaks scores)
  Note over Sessions,Apps: Async completion job builds private ReviewerReport
  ForumSrv->>Apps: GET /v1/applications/{sessionId} (applications key, server-only)
  Apps-->>ForumSrv: ReviewerReport + transcript + advisory recommendation
  ForumSrv->>Apps: POST /decision (approved or declined)
  Apps-->>ForumSrv: accessSecret + signed webhook application.decided
  ForumSrv->>Sessions: POST /access (verify accessSecret) & grant Forum membership
```

---

## 3. Side-by-side comparison

| Dimension | COLORS Website Submissions | COLORS Forum Submissions |
| --- | --- | --- |
| **Entry UI** | Existing COLORS website submission form + `colors-admin` queue | Embedded Forum `/apply` flow via `<GatekeeperV2 />` |
| **API key scope(s)** | `submissions` | `conversations` (browser proxy) + `applications` (server review) |
| **SDK server helper** | `createGrouchoTriageRelay` (requires admin `authorize`) | `createGrouchoApplicantRelay` + `createServerClient` |
| **Email & PII handling** | Real emails stay in COLORS; `prepareSubmissionsForTriage()` hashes before transit | Captured once at session start/access; age & links excluded from AI prompts |
| **AI output** | Unified artist clusters (`Possible spam`, `Collisions`, `Related groups`) | One-question-at-a-time conversation + private `ReviewerReport` |
| **Human action** | 1-click Squash, Flag, Note, Dismiss (`POST /actions`) | Approve, Decline, Correct, Cohort placement (`POST /decision`) |
| **React widgets** | `useSubmissionTriage`, `TriageOverviewBar`, `TriageFindingsPanel`, `TriageRowBadge` | `GrouchoProvider`, `GatekeeperV2`, `ArtistIntakeForm` |

---

## Related guides & authorities

- Interactive web guide: [`/docs#visual-guides`](../components/docs/ColorsVisualGuides.tsx)
- Submission Triage contract & SDK: [`docs/submission-triage-api.md`](submission-triage-api.md)
- Forum artist intake & pilot ops: [`docs/artist-forum-application.md`](artist-forum-application.md), [`docs/colors-admin-pilot.md`](colors-admin-pilot.md)
- OpenAPI specification: [`docs/api/openapi.yaml`](api/openapi.yaml)
