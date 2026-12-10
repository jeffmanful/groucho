export type HttpMethod = "GET" | "POST" | "PUT" | "PATCH" | "DELETE"

export type ApiScope = "submissions" | "conversations" | "applications"

export type ApiParameterDoc = {
  name: string
  in: "path" | "query" | "body"
  type: string
  required?: boolean
  description: string
}

export type ApiStatusDoc = {
  code: number
  meaning: string
}

export type ApiEndpointDoc = {
  id: string
  group: "submission-triage" | "conversations" | "applications"
  method: HttpMethod
  path: string
  summary: string
  description: string
  scope: ApiScope
  operationId: string
  parameters?: ApiParameterDoc[]
  requestExample?: string
  sdkExample: string
  responseExample: string
  statuses: ApiStatusDoc[]
}

export const API_GROUPS: Array<{
  id: ApiEndpointDoc["group"]
  title: string
  scope: ApiScope
  tagline: string
}> = [
  {
    id: "submission-triage",
    title: "Submission triage",
    scope: "submissions",
    tagline:
      "Schema discovery, duplicate/spam clustering, artist-labeled findings, curator squash/flag actions, and cleaned queue projections.",
  },
  {
    id: "conversations",
    title: "Conversations & intake",
    scope: "conversations",
    tagline:
      "Interactive qualifying conversations, access email verification, and drop entry recording.",
  },
  {
    id: "applications",
    title: "Applications & cohorts",
    scope: "applications",
    tagline:
      "Server-only review queues, reviewer reports, approval/correction lifecycle, outcome reporting, and cohort placement.",
  },
]

export const FIELD_ROLE_DOCS: Array<{ role: string; purpose: string }> = [
  { role: "strong_id", purpose: "Exact canonical external artist or subject ID." },
  {
    role: "profile_url",
    purpose: "Social or artist links & handles (Instagram, TikTok, YouTube, Spotify, etc.).",
  },
  {
    role: "work_url",
    purpose:
      "Submitted track, video, or portfolio URLs (tracking query params and storefront codes stripped; Spotify ID case preserved).",
  },
  { role: "work_title", purpose: "Normalized work or track title (>= 6 characters)." },
  {
    role: "subject_name",
    purpose:
      "Artist or subject display name; normalized case/spacing-insensitively and shown first across UI & findings.",
  },
  {
    role: "submitter",
    purpose: "Submitter email, contact handle, or hashed token (always masked before persistence or AI prompts).",
  },
  {
    role: "free_text",
    purpose: "Bio or pitch text for copy-paste detection and bio name mentions (PII redacted before storage/LLM).",
  },
  { role: "status", purpose: "Lifecycle status field included in compact cluster summaries." },
  { role: "ignore", purpose: "Excluded from clustering (avatars, metrics, country, etc.)." },
]

export const ERROR_CODES_DOCS: Array<{ status: number; title: string; detail: string }> = [
  {
    status: 400,
    title: "Bad Request",
    detail:
      "Invalid JSON body, missing required fields, batch > 2,000 items, or unconfigured project schema.",
  },
  {
    status: 401,
    title: "Unauthorized",
    detail: "Missing, malformed, revoked, or expired Bearer API key.",
  },
  {
    status: 403,
    title: "Forbidden",
    detail:
      "Valid key with the wrong scope (for example, a conversations key calling submissions or applications routes).",
  },
  {
    status: 404,
    title: "Not Found",
    detail: "Resource ID (action, dismissal, session, cohort) does not exist in this project.",
  },
  {
    status: 409,
    title: "Conflict",
    detail:
      "Optimistic concurrency mismatch (`expectedDecisionId`), session already concluded, or cohort capacity reached.",
  },
  {
    status: 429,
    title: "Too Many Requests",
    detail:
      "Per-key rate limit exceeded on `/v1/submissions/triage/*` (default 120/min). Check the `Retry-After` response header.",
  },
]

export const SDK_SNIPPETS = {
  relay: `// app/api/groucho/triage/[...path]/route.ts
import { createGrouchoTriageRelay } from "@groucho-gatekeeper/sdk/server"
import { isAdminSession } from "@/lib/auth"

const relay = createGrouchoTriageRelay({
  baseUrl: process.env.GROUCHO_API_BASE_URL!,
  apiKey: process.env.GROUCHO_SUBMISSIONS_API_KEY!, // submissions scope
  authorize: async (req) => isAdminSession(req),
})

export async function GET(req: Request, ctx: { params: Promise<{ path: string[] }> }) {
  return relay(req, (await ctx.params).path)
}
export const POST = GET
export const PUT = GET
export const PATCH = GET
export const DELETE = GET`,
  headless: `import {
  createClient,
  prepareSubmissionsForTriage,
  applyTriageToSubmissions,
} from "@groucho-gatekeeper/sdk"

const client = createClient({ baseUrl: "/api/groucho/triage" })

// 1. One-way hash emails before sending; hostRows keeps real emails untouched
const safePayload = await prepareSubmissionsForTriage(hostRows, {
  hashFields: ["email"],
  salt: "my-project",
})

// 2. Analyze the batch (hydrates cleanedQueue & artist-labeled findings)
const triage = await client.triage.analyze({
  submissions: safePayload,
  autoDiscover: true,
})

// 3. Join statuses back onto your typed rows (keeps emails on kept & squashedRows)
const { visibleRows, hiddenRows, counts } = applyTriageToSubmissions(hostRows, {
  result: triage,
})`,
  react: `"use client"

import "@groucho-gatekeeper/sdk/groucho.css"
import { useState } from "react"
import {
  useSubmissionTriage,
  TriageOverviewBar,
  TriageFindingsPanel,
  TriageRowBadge,
  type TriageOverviewFilter,
} from "@groucho-gatekeeper/sdk/react"

export function SubmissionsAdmin({ rows }: { rows: Array<{ id: string; artist_name: string; email: string }> }) {
  const [filter, setFilter] = useState<TriageOverviewFilter>("all")
  const triage = useSubmissionTriage({
    baseUrl: "/api/groucho/triage",
    submissions: rows,
  })

  const displayRows =
    filter === "hidden"
      ? triage.queue.hiddenRows
      : triage.queue.visibleRows.filter((item) => {
          if (filter === "flagged") return item.flags.length > 0
          if (filter === "clean") return item.flags.length === 0 && item.state === "clean"
          return true
        })

  return (
    <div style={{ display: "grid", gap: 16 }}>
      <TriageOverviewBar
        totalSubmissions={triage.queue.counts.total}
        collisionCount={triage.activeFindings.collisions.length}
        groupCount={triage.activeFindings.groups.length}
        possibleSpamCount={triage.activeFindings.possibleSpam.length}
        squashedCount={triage.queue.counts.squashed}
        flaggedCount={triage.queue.counts.flagged}
        visibleCount={triage.queue.counts.visible}
        filter={filter}
        onFilterChange={setFilter}
        onRunTriage={() => void triage.runAnalyze()}
        busy={triage.busy === "analyze"}
      />

      <TriageFindingsPanel
        collisions={triage.activeFindings.collisions}
        groups={triage.activeFindings.groups}
        possibleSpam={triage.activeFindings.possibleSpam}
        submissionLabels={triage.submissionLabels}
        submissionStatuses={triage.submissionStatuses}
        busy={triage.busy !== null}
        onSquash={triage.squash}
        onFlag={triage.flag}
        onAddNote={triage.addNote}
        onDismiss={triage.dismiss}
      />

      <table>
        <tbody>
          {displayRows.map(({ id, row, state, squashedCount, flags, notes }) => (
            <tr key={id}>
              <td>{row.artist_name}</td>
              <td>{row.email}</td>
              <td>
                <TriageRowBadge
                  state={state}
                  squashedCount={squashedCount}
                  flags={flags}
                  notes={notes}
                />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}`,
  css: `/* Theme overrides around @groucho-gatekeeper/sdk/groucho.css */
.groucho-triage-bar,
.groucho-triage-panel,
.groucho-triage-card {
  --groucho-bg: #ffffff;
  --groucho-surface: #f7f7f8;
  --groucho-fg: #111827;
  --groucho-muted: #6b7280;
  --groucho-border: rgba(17, 24, 39, 0.12);
  --groucho-accent: #111827;
  --groucho-accent-fg: #ffffff;
  --groucho-error: #dc2626;
  --groucho-warning: #d97706;
  --groucho-success: #16a34a;
}`,
}

export const API_ENDPOINTS: ApiEndpointDoc[] = [
  // ── Submission Triage (12 endpoints) ───────────────────────────────────────
  {
    id: "triage-discover",
    group: "submission-triage",
    method: "POST",
    path: "/v1/submissions/triage/discover",
    summary: "Inspect sample shape & generate field mappings",
    description:
      "Inspects up to 50 sample records (redacting PII before storage/LLM calls), infers field roles, configures baseline rules, and returns 0–4 high-signal clarifying questions when project policy is ambiguous.",
    scope: "submissions",
    operationId: "discoverSubmissionTriageSchema",
    parameters: [
      {
        name: "sampleSubmissions",
        in: "body",
        type: "object[]",
        required: true,
        description: "Up to 50 representative submission objects (emails are redacted automatically).",
      },
      {
        name: "projectContext",
        in: "body",
        type: "string",
        description: "Plain-English description of your submission queue and curation rules.",
      },
      {
        name: "answers",
        in: "body",
        type: "{ questionId, answer }[]",
        description: "Answers to previously returned clarifyingQuestions.",
      },
    ],
    requestExample: `{
  "projectContext": "Music showcase submissions. Duplicate campaigns should be squashed; returning artists with new tracks stay grouped.",
  "sampleSubmissions": [
    {
      "id": "sub-101",
      "artist_name": "Artist One",
      "email": "hashed:8f14e45fceea167a",
      "instagram_handle": "@artistone",
      "tracks": "[\\"https://open.spotify.com/track/4uLU6hMCjMI75M1A2tKUQC\\"]",
      "created_at": "2026-12-08T09:00:00Z"
    }
  ]
}`,
    sdkExample: `const discovery = await client.triage.discover({
  projectContext: "Music showcase queue.",
  sampleSubmissions: safeSamples,
})`,
    responseExample: `{
  "config": { "revision": 1, "status": "draft", "idField": "id", "timestampField": "created_at", "fields": [] },
  "summary": "Flat artist submission schema with handle fields and JSON-encoded track URLs.",
  "ready": false,
  "clarifyingQuestions": [
    {
      "id": "repeat_subject_new_work",
      "question": "If the same artist submits again with a different track, should it be grouped or flagged as a collision?",
      "whyItMatters": "Controls whether returning artists stay in Related Groups.",
      "suggestedOptions": ["Group with new work", "Flag as collision"],
      "answer": null
    }
  ],
  "aiDegraded": false
}`,
    statuses: [
      { code: 200, meaning: "Schema analyzed and saved" },
      { code: 400, meaning: "Invalid sample payload" },
      { code: 401, meaning: "Missing or invalid API key" },
      { code: 403, meaning: "Wrong API key scope" },
    ],
  },
  {
    id: "triage-config-get",
    group: "submission-triage",
    method: "GET",
    path: "/v1/submissions/triage/config",
    summary: "Get saved triage configuration",
    description:
      "Returns the current saved field mappings, rules, clarifying questions, and sample shape for this project (`null` if `/discover` has not been run yet).",
    scope: "submissions",
    operationId: "getSubmissionTriageConfig",
    sdkExample: `const { config } = await client.triage.getConfig()`,
    responseExample: `{
  "config": {
    "id": "8e12a300-4d21-4c9b-9c2a-111122223333",
    "revision": 2,
    "status": "ready",
    "idField": "id",
    "timestampField": "created_at",
    "rules": {
      "allowRepeatSubjectWithNewWork": true,
      "allowRepresentativeMultipleSubjects": true,
      "burstWindowMinutes": 10,
      "burstThreshold": 3
    }
  }
}`,
    statuses: [
      { code: 200, meaning: "Configuration returned (or null)" },
      { code: 401, meaning: "Unauthorized" },
      { code: 403, meaning: "Wrong scope" },
    ],
  },
  {
    id: "triage-config-put",
    group: "submission-triage",
    method: "PUT",
    path: "/v1/submissions/triage/config",
    summary: "Update field roles, rules, or question answers",
    description:
      "Replaces any subset of `status`, `projectContext`, `idField`, `timestampField`, `fields`, `clarifyingQuestions`, or `rules` and increments the config revision.",
    scope: "submissions",
    operationId: "putSubmissionTriageConfig",
    parameters: [
      { name: "status", in: "body", type: '"draft" | "ready"', description: "Lifecycle state of the configuration." },
      { name: "fields", in: "body", type: "TriageFieldMapping[]", description: "Explicit `{ path, role }` overrides." },
      { name: "rules", in: "body", type: "TriageRules", description: "Burst thresholds and repeat/representative policies." },
    ],
    requestExample: `{
  "status": "ready",
  "rules": {
    "allowRepeatSubjectWithNewWork": true,
    "allowRepresentativeMultipleSubjects": true,
    "burstWindowMinutes": 10,
    "burstThreshold": 3
  }
}`,
    sdkExample: `const { config } = await client.triage.updateConfig({
  status: "ready",
  rules: { burstWindowMinutes: 10, burstThreshold: 3 },
})`,
    responseExample: `{
  "config": {
    "revision": 3,
    "status": "ready",
    "rules": {
      "allowRepeatSubjectWithNewWork": true,
      "allowRepresentativeMultipleSubjects": true,
      "burstWindowMinutes": 10,
      "burstThreshold": 3
    }
  }
}`,
    statuses: [
      { code: 200, meaning: "Configuration updated" },
      { code: 400, meaning: "Invalid field role or rules payload" },
    ],
  },
  {
    id: "triage-analyze",
    group: "submission-triage",
    method: "POST",
    path: "/v1/submissions/triage/analyze",
    summary: "Analyze a batch & return findings + cleanedQueue",
    description:
      "Runs deterministic candidate unification (strong IDs, handles, tracks, subject names, copy-paste bios, burst windows) plus optional AI reasoning over up to 2,000 submissions. Persists a PII-free run summary and returns artist-labeled findings alongside `cleanedQueue`.",
    scope: "submissions",
    operationId: "analyzeSubmissionTriage",
    parameters: [
      { name: "submissions", in: "body", type: "object[]", required: true, description: "1–2,000 submissions (pre-hash emails client-side with prepareSubmissionsForTriage)." },
      { name: "autoDiscover", in: "body", type: "boolean", description: "Auto-configure or re-learn schema if missing or columns changed." },
      { name: "useAi", in: "body", type: "boolean", description: "Set false for deterministic-only mode (default true)." },
      { name: "saveRun", in: "body", type: "boolean", description: "Persist the PII-free run summary in Groucho (default true)." },
      { name: "includeCleanedRecords", in: "body", type: "boolean", description: "Include ephemeral `cleanedRecords` in HTTP response without storing raw payloads." },
    ],
    requestExample: `{
  "autoDiscover": true,
  "submissions": [
    {
      "id": "sub-101",
      "artist_name": "Artist One",
      "email": "hashed:8f14e45fceea167a",
      "instagram_handle": "@artistone",
      "tracks": "[\\"https://open.spotify.com/track/4uLU6hMCjMI75M1A2tKUQC\\"]",
      "created_at": "2026-12-08T09:00:00Z"
    },
    {
      "id": "sub-102",
      "artist_name": "Artist One",
      "email": "hashed:c4ca4238a0b92382",
      "instagram_handle": "artistone",
      "tracks": "[\\"https://open.spotify.com/track/4uLU6hMCjMI75M1A2tKUQC\\"]",
      "created_at": "2026-12-08T09:02:00Z"
    }
  ]
}`,
    sdkExample: `const safe = await prepareSubmissionsForTriage(rows)
const result = await client.triage.analyze({
  submissions: safe,
  autoDiscover: true,
})`,
    responseExample: `{
  "runId": "3f9a1c10-6b6e-4c4b-9e73-92f1e1a0b001",
  "configRevision": 1,
  "summary": {
    "totalSubmissions": 2,
    "collisionCount": 1,
    "groupCount": 0,
    "possibleSpamCount": 0,
    "squashedSubmissionsCount": 0,
    "flaggedSubmissionsCount": 0,
    "aiDegraded": false
  },
  "collisions": [
    {
      "id": "collision:9e1b2c3d4e5f6a7b",
      "fingerprint": "9e1b2c3d4e5f6a7b",
      "category": "collision",
      "confidence": "high",
      "title": "Duplicate submission for Artist One (2 submissions)",
      "reasoning": "Matched on artist \\"Artist One\\" and repeated work.",
      "recommendedAction": "Squash all 2 entries into one canonical submission.",
      "submissionIds": ["sub-101", "sub-102"],
      "submissions": [
        { "id": "sub-101", "label": "Artist One", "submittedAt": "2026-12-08T09:00:00Z" },
        { "id": "sub-102", "label": "Artist One", "submittedAt": "2026-12-08T09:02:00Z" }
      ]
    }
  ],
  "groups": [],
  "possibleSpam": [],
  "submissionLabels": { "sub-101": "Artist One", "sub-102": "Artist One" },
  "cleanedQueue": {
    "originalCount": 2,
    "keptCount": 2,
    "squashedCount": 0,
    "flaggedCount": 0,
    "keptIds": ["sub-101", "sub-102"],
    "hiddenIds": [],
    "entries": [
      { "id": "sub-101", "label": "Artist One", "state": "clean", "squashedCount": 0, "flags": [], "notes": [] },
      { "id": "sub-102", "label": "Artist One", "state": "clean", "squashedCount": 0, "flags": [], "notes": [] }
    ]
  }
}`,
    statuses: [
      { code: 200, meaning: "Batch analyzed" },
      { code: 400, meaning: "Schema not configured or batch > 2,000 items" },
      { code: 429, meaning: "Rate limit exceeded" },
    ],
  },
  {
    id: "triage-runs-get",
    group: "submission-triage",
    method: "GET",
    path: "/v1/submissions/triage/runs",
    summary: "Hydrate latest saved runs & current action statuses",
    description:
      "Fetches saved triage runs (`latest` + `runs[]`), current `actions[]`, and reduced `submissionStatuses` so admin dashboards load instantly without paying LLM latency on refresh.",
    scope: "submissions",
    operationId: "listSubmissionTriageRuns",
    parameters: [
      { name: "limit", in: "query", type: "integer (1–20)", description: "Max runs to return (default 1)." },
    ],
    sdkExample: `const { latest, actions, submissionStatuses } = await client.triage.getRuns({ limit: 1 })`,
    responseExample: `{
  "latest": {
    "id": "3f9a1c10-6b6e-4c4b-9e73-92f1e1a0b001",
    "configRevision": 1,
    "submissionCount": 50,
    "createdAt": "2026-12-08T18:00:00Z",
    "result": { "...": "SubmissionTriageResult" }
  },
  "runs": [],
  "actions": [],
  "submissionStatuses": {}
}`,
    statuses: [
      { code: 200, meaning: "Latest runs and statuses returned" },
      { code: 403, meaning: "Wrong API key scope" },
    ],
  },
  {
    id: "triage-actions-list",
    group: "submission-triage",
    method: "GET",
    path: "/v1/submissions/triage/actions",
    summary: "List curator actions & reduced submission statuses",
    description:
      "Returns all recorded `squash`, `flag`, and `note` actions plus the deterministically reduced `submissionStatuses` map.",
    scope: "submissions",
    operationId: "listSubmissionTriageActions",
    sdkExample: `const { actions, submissionStatuses } = await client.triage.listActions()`,
    responseExample: `{
  "actions": [],
  "submissionStatuses": {
    "sub-101": {
      "submissionId": "sub-101",
      "state": "kept",
      "squashedInto": null,
      "squashedSubmissionIds": ["sub-102"],
      "flags": ["duplicate"],
      "notes": [],
      "actionIds": ["act-1"]
    }
  }
}`,
    statuses: [{ code: 200, meaning: "Actions & statuses returned" }],
  },
  {
    id: "triage-actions-post",
    group: "submission-triage",
    method: "POST",
    path: "/v1/submissions/triage/actions",
    summary: "Squash duplicates, flag spam, or attach a curator note",
    description:
      "Persists a curator decision and immediately returns `{ action, submissionStatuses }`. For `squash`, specify `primarySubmissionId` (kept) and all `targetSubmissionIds` (up to 2,000); all non-primary targets transition to `state: \"squashed\"`.",
    scope: "submissions",
    operationId: "createSubmissionTriageAction",
    parameters: [
      { name: "actionType", in: "body", type: '"squash" | "flag" | "note"', required: true, description: "Curator action type." },
      { name: "targetSubmissionIds", in: "body", type: "string[]", required: true, description: "1–2,000 IDs (min 2 for squash)." },
      { name: "primarySubmissionId", in: "body", type: "string", description: "Required for `squash`; must appear in `targetSubmissionIds`." },
      { name: "flag", in: "body", type: '"spam" | "suspicious" | "duplicate" | "needs_review" | null', description: "Required for `flag`, optional for `squash`." },
      { name: "note", in: "body", type: "string | null", description: "Required for `note` (max 2,000 chars)." },
    ],
    requestExample: `{
  "fingerprint": "9e1b2c3d4e5f6a7b",
  "findingCategory": "collision",
  "actionType": "squash",
  "primarySubmissionId": "sub-101",
  "targetSubmissionIds": ["sub-101", "sub-102"],
  "flag": "duplicate",
  "note": "Kept original entry and merged duplicate."
}`,
    sdkExample: `const { action, submissionStatuses } = await client.triage.createAction({
  actionType: "squash",
  primarySubmissionId: "sub-101",
  targetSubmissionIds: ["sub-101", "sub-102"],
  flag: "duplicate",
})`,
    responseExample: `{
  "action": {
    "id": "a1b2c3d4-0001-4000-8000-000000000001",
    "actionType": "squash",
    "primarySubmissionId": "sub-101",
    "targetSubmissionIds": ["sub-101", "sub-102"],
    "squashedSubmissionIds": ["sub-102"],
    "flag": "duplicate",
    "note": "Kept original entry and merged duplicate."
  },
  "submissionStatuses": {
    "sub-101": { "submissionId": "sub-101", "state": "kept", "squashedSubmissionIds": ["sub-102"], "flags": ["duplicate"] },
    "sub-102": { "submissionId": "sub-102", "state": "squashed", "squashedInto": "sub-101", "flags": ["duplicate"] }
  }
}`,
    statuses: [
      { code: 201, meaning: "Action persisted and statuses recalculated" },
      { code: 400, meaning: "Validation failure (e.g. missing primarySubmissionId)" },
    ],
  },
  {
    id: "triage-actions-patch",
    group: "submission-triage",
    method: "PATCH",
    path: "/v1/submissions/triage/actions/{actionId}",
    summary: "Edit note, flag, or primary entry on an action",
    description:
      "Updates `primarySubmissionId` (squash actions only), `flag`, or `note` and returns `{ action, submissionStatuses }`.",
    scope: "submissions",
    operationId: "updateSubmissionTriageAction",
    parameters: [
      { name: "actionId", in: "path", type: "uuid", required: true, description: "Saved action UUID." },
      { name: "primarySubmissionId", in: "body", type: "string", description: "Switch kept primary entry within targetSubmissionIds." },
      { name: "flag", in: "body", type: "TriageFlag | null", description: "Update or clear flag." },
      { name: "note", in: "body", type: "string | null", description: "Update or clear curator note." },
    ],
    requestExample: `{
  "note": "Verified duplicate submission after review."
}`,
    sdkExample: `await client.triage.updateAction(actionId, { note: "Verified duplicate." })`,
    responseExample: `{
  "action": { "id": "a1b2c3d4-0001-4000-8000-000000000001", "note": "Verified duplicate submission after review." },
  "submissionStatuses": {}
}`,
    statuses: [
      { code: 200, meaning: "Action updated" },
      { code: 400, meaning: "Invalid update" },
      { code: 404, meaning: "Action not found" },
    ],
  },
  {
    id: "triage-actions-delete",
    group: "submission-triage",
    method: "DELETE",
    path: "/v1/submissions/triage/actions/{actionId}",
    summary: "Undo a triage action",
    description:
      "Deletes a recorded squash, flag, or note action (un-squashing merged submissions).",
    scope: "submissions",
    operationId: "deleteSubmissionTriageAction",
    parameters: [
      { name: "actionId", in: "path", type: "uuid", required: true, description: "Saved action UUID." },
    ],
    sdkExample: `await client.triage.deleteAction(actionId)`,
    responseExample: `// HTTP 204 No Content`,
    statuses: [
      { code: 204, meaning: "Action removed" },
      { code: 404, meaning: "Action not found" },
    ],
  },
  {
    id: "triage-dismissals-list",
    group: "submission-triage",
    method: "GET",
    path: "/v1/submissions/triage/dismissals",
    summary: "List dismissed triage findings",
    description:
      "Lists finding fingerprints and pairwise exclusions dismissed by curators so future runs skip them.",
    scope: "submissions",
    operationId: "listSubmissionTriageDismissals",
    sdkExample: `const { dismissals } = await client.triage.listDismissals()`,
    responseExample: `{
  "dismissals": [
    {
      "id": "d1000000-0000-4000-8000-000000000001",
      "fingerprint": "9e1b2c3d4e5f6a7b",
      "category": "group",
      "submissionIds": ["sub-109", "sub-110"],
      "reason": "Different artists sharing a stage name"
    }
  ]
}`,
    statuses: [{ code: 200, meaning: "Dismissals returned" }],
  },
  {
    id: "triage-dismissals-post",
    group: "submission-triage",
    method: "POST",
    path: "/v1/submissions/triage/dismissals",
    summary: "Dismiss a finding (suppress on future runs)",
    description:
      "Marks a cluster (or pair) as intentionally ignored so future `/analyze` calls place it in `suppressedFindings`.",
    scope: "submissions",
    operationId: "createSubmissionTriageDismissal",
    parameters: [
      { name: "category", in: "body", type: '"collision" | "group" | "possible_spam"', required: true, description: "Finding category." },
      { name: "submissionIds", in: "body", type: "string[]", required: true, description: "Submission IDs belonging to the finding." },
      { name: "fingerprint", in: "body", type: "string", description: "Optional finding fingerprint (computed automatically if omitted)." },
      { name: "reason", in: "body", type: "string", description: "Optional curator explanation." },
    ],
    requestExample: `{
  "category": "group",
  "submissionIds": ["sub-109", "sub-110"],
  "reason": "Different artists in UK and LA"
}`,
    sdkExample: `await client.triage.createDismissal({
  fingerprint: finding.fingerprint,
  category: finding.category,
  submissionIds: finding.submissionIds,
  reason: "Different artists",
})`,
    responseExample: `{
  "dismissal": { "id": "d1000000-0000-4000-8000-000000000001", "category": "group" },
  "created": true
}`,
    statuses: [
      { code: 201, meaning: "Dismissal created" },
      { code: 200, meaning: "Already dismissed (idempotent)" },
    ],
  },
  {
    id: "triage-dismissals-delete",
    group: "submission-triage",
    method: "DELETE",
    path: "/v1/submissions/triage/dismissals/{dismissalId}",
    summary: "Remove a dismissal",
    description:
      "Deletes a dismissal record so subsequent `/analyze` runs can surface the cluster again.",
    scope: "submissions",
    operationId: "deleteSubmissionTriageDismissal",
    parameters: [
      { name: "dismissalId", in: "path", type: "uuid", required: true, description: "Dismissal UUID." },
    ],
    sdkExample: `await client.triage.deleteDismissal(dismissalId)`,
    responseExample: `// HTTP 204 No Content`,
    statuses: [
      { code: 204, meaning: "Dismissal removed" },
      { code: 404, meaning: "Dismissal not found" },
    ],
  },

  // ── Conversations & Intake (5 endpoints) ──────────────────────────────────
  {
    id: "sessions-start",
    group: "conversations",
    method: "POST",
    path: "/v1/sessions/{sessionId}/start",
    summary: "Bootstrap or resume a conversation session",
    description:
      "Idempotently creates a session and returns Groucho's opening message (or restores an active session with `resumed: true`).",
    scope: "conversations",
    operationId: "startSession",
    parameters: [
      { name: "sessionId", in: "path", type: "string (8–128 chars)", required: true, description: "Client-generated opaque session UUID." },
      { name: "applicant", in: "body", type: "{ email, name?, artist?, details? }", description: "Applicant identity (required for gatekeeper)." },
      { name: "invitationToken", in: "body", type: "string", description: "Required for invitation-only projects." },
    ],
    requestExample: `{
  "applicant": {
    "email": "applicant@example.test",
    "name": "Jordan Example"
  }
}`,
    sdkExample: `const session = await client.startSession(sessionId, {
  applicant: { email: "applicant@example.test", name: "Jordan Example" },
})`,
    responseExample: `{
  "message": "Welcome! Tell me a bit about the music you are working on.",
  "status": "active",
  "projectType": "gatekeeper",
  "resumed": false
}`,
    statuses: [
      { code: 200, meaning: "Started or resumed" },
      { code: 400, meaning: "Missing applicant identity" },
      { code: 409, meaning: "Session already concluded" },
    ],
  },
  {
    id: "sessions-messages",
    group: "conversations",
    method: "POST",
    path: "/v1/sessions/{sessionId}/messages",
    summary: "Send an applicant message and get Groucho's reply",
    description:
      "Appends a user turn and returns Groucho's next question, interactive UI prompt (`ui`), and current session status.",
    scope: "conversations",
    operationId: "postSessionMessage",
    parameters: [
      { name: "sessionId", in: "path", type: "string", required: true, description: "Session identifier." },
      { name: "message", in: "body", type: "string", required: true, description: "Applicant message (1–8,000 chars)." },
    ],
    requestExample: `{
  "message": "I produce ambient electronic music in Bristol."
}`,
    sdkExample: `const reply = await client.sendMessage(sessionId, {
  message: "I produce ambient electronic music in Bristol.",
})`,
    responseExample: `{
  "message": "How did that Bristol sound first take shape for you?",
  "status": "active",
  "scores": { "specificity": 0.65, "authenticity": 0.72, "cultural_depth": 0.6, "overall": 0.66 }
}`,
    statuses: [
      { code: 200, meaning: "Reply returned" },
      { code: 409, meaning: "Session already concluded" },
      { code: 503, meaning: "Model unavailable (retryable)" },
    ],
  },
  {
    id: "sessions-get",
    group: "conversations",
    method: "GET",
    path: "/v1/sessions/{sessionId}",
    summary: "Get session metadata and latest outcome",
    description: "Retrieves the session state, latest outcome token, and summary profile metadata.",
    scope: "conversations",
    operationId: "getSession",
    parameters: [
      { name: "sessionId", in: "path", type: "string", required: true, description: "Session identifier." },
    ],
    sdkExample: `const session = await client.getSession(sessionId)`,
    responseExample: `{
  "id": "550e8400-e29b-41d4-a716-446655440000",
  "status": "completed",
  "turnCount": 5
}`,
    statuses: [
      { code: 200, meaning: "Session returned" },
      { code: 404, meaning: "Unknown session" },
    ],
  },
  {
    id: "sessions-access",
    group: "conversations",
    method: "POST",
    path: "/v1/sessions/{sessionId}/access",
    summary: "Submit email after client approval",
    description:
      "Verifies either explicit human approval or an enabled client policy via its issued `secret` before recording profile email capture.",
    scope: "conversations",
    operationId: "postSessionAccess",
    parameters: [
      { name: "sessionId", in: "path", type: "string", required: true, description: "Session identifier." },
      { name: "email", in: "body", type: "string (email)", required: true, description: "Approved applicant email." },
      { name: "secret", in: "body", type: "uuid", description: "Access secret issued on approval." },
    ],
    requestExample: `{
  "email": "applicant@example.test",
  "secret": "9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d"
}`,
    sdkExample: `await client.submitAccessEmail(sessionId, { email: "applicant@example.test", secret })`,
    responseExample: `{ "ok": true }`,
    statuses: [
      { code: 200, meaning: "Accepted" },
      { code: 403, meaning: "Session not eligible or invalid secret" },
    ],
  },
  {
    id: "entries-post",
    group: "conversations",
    method: "POST",
    path: "/v1/entries",
    summary: "Submit a drop entry without a conversation",
    description:
      "Records a standalone drop entry (email, name, phone, socials, and custom drop fields). Idempotent by `sessionId`.",
    scope: "conversations",
    operationId: "submitEntry",
    parameters: [
      { name: "sessionId", in: "body", type: "string", required: true, description: "Unique attempt identifier." },
      { name: "email", in: "body", type: "string (email)", required: true, description: "Entrant email." },
    ],
    requestExample: `{
  "sessionId": "entry-0001",
  "email": "entrant@example.test",
  "name": "Taylor Example"
}`,
    sdkExample: `const entry = await client.submitEntry({ sessionId: "entry-0001", email: "entrant@example.test" })`,
    responseExample: `{ "id": "entry-0001", "duplicate": false }`,
    statuses: [
      { code: 201, meaning: "Entry recorded" },
      { code: 200, meaning: "Duplicate sessionId; original returned" },
    ],
  },

  // ── Applications & Cohorts (7 endpoints) ──────────────────────────────────
  {
    id: "applications-list",
    group: "applications",
    method: "GET",
    path: "/v1/applications",
    summary: "List applications with Groucho assessments",
    description:
      "Server-only endpoint returning paginated applications filtered by review queue, suitability sort, search query, audience, or AI recommendation.",
    scope: "applications",
    operationId: "listApplications",
    parameters: [
      { name: "queue", in: "query", type: "string", description: "ready_for_review | awaiting_assessment | approved | declined | all" },
      { name: "sort", in: "query", type: "string", description: "suitability | newest | oldest | longest_waiting" },
      { name: "q", in: "query", type: "string", description: "Search applicant name, email, or artist name." },
      { name: "limit", in: "query", type: "integer (1–100)", description: "Page size (default 50)." },
    ],
    sdkExample: `const page = await serverClient.listApplications({ queue: "ready_for_review", sort: "suitability" })`,
    responseExample: `{
  "items": [],
  "total": 0,
  "limit": 50,
  "offset": 0
}`,
    statuses: [
      { code: 200, meaning: "Page returned" },
      { code: 403, meaning: "Requires applications key" },
    ],
  },
  {
    id: "applications-get",
    group: "applications",
    method: "GET",
    path: "/v1/applications/{sessionId}",
    summary: "Get application detail, reviewer report & transcript",
    description: "Returns the full private reviewer report, evidence references, and conversation history for a session.",
    scope: "applications",
    operationId: "getApplication",
    parameters: [
      { name: "sessionId", in: "path", type: "string", required: true, description: "Application session ID." },
    ],
    sdkExample: `const detail = await serverClient.getApplication(sessionId)`,
    responseExample: `{
  "sessionId": "550e8400-e29b-41d4-a716-446655440000",
  "reviewStatus": "pending",
  "report": { "advisory_recommendation": "recommend", "confidence_score": 0.86 }
}`,
    statuses: [
      { code: 200, meaning: "Application detail returned" },
      { code: 404, meaning: "Unknown application" },
    ],
  },
  {
    id: "applications-decide",
    group: "applications",
    method: "POST",
    path: "/v1/applications/{sessionId}/decision",
    summary: "Approve or decline an application",
    description:
      "Records the reviewer decision (first decision wins), emits `application.decided`, and returns `accessSecret` on approval.",
    scope: "applications",
    operationId: "decideApplication",
    parameters: [
      { name: "sessionId", in: "path", type: "string", required: true, description: "Application session ID." },
      { name: "decision", in: "body", type: '"approved" | "declined"', required: true, description: "Final decision." },
      { name: "reason", in: "body", type: "string", description: "Required when declining." },
    ],
    requestExample: `{
  "decision": "approved",
  "reviewer": { "email": "curator@example.test", "name": "Lead Curator" }
}`,
    sdkExample: `const res = await serverClient.decideApplication(sessionId, { decision: "approved" })`,
    responseExample: `{
  "reviewStatus": "approved",
  "accessSecret": "9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d"
}`,
    statuses: [
      { code: 201, meaning: "Decision recorded" },
      { code: 409, meaning: "Already decided or incomplete" },
    ],
  },
  {
    id: "applications-correct",
    group: "applications",
    method: "POST",
    path: "/v1/applications/{sessionId}/correction",
    summary: "Correct an existing decision",
    description:
      "Appends an auditable correction to decision history and emits `application.decision_corrected`. Use `expectedDecisionId` for optimistic concurrency.",
    scope: "applications",
    operationId: "correctApplication",
    parameters: [
      { name: "sessionId", in: "path", type: "string", required: true, description: "Application session ID." },
      { name: "decision", in: "body", type: '"approved" | "declined"', required: true, description: "New decision." },
      { name: "reason", in: "body", type: "string", required: true, description: "Explanation for the correction." },
    ],
    requestExample: `{
  "decision": "declined",
  "reason": "Duplicate campaign submitted under secondary account."
}`,
    sdkExample: `await serverClient.correctApplication(sessionId, { decision: "declined", reason: "Duplicate" })`,
    responseExample: `{ "reviewStatus": "declined" }`,
    statuses: [
      { code: 201, meaning: "Correction recorded" },
      { code: 409, meaning: "Concurrency mismatch" },
    ],
  },
  {
    id: "applications-outcomes",
    group: "applications",
    method: "POST",
    path: "/v1/applications/{sessionId}/outcomes",
    summary: "Report post-decision outcomes",
    description: "Records downstream milestones (invited, joined, active, left) so Groucho can calibrate recommendation quality.",
    scope: "applications",
    operationId: "reportApplicationOutcome",
    parameters: [
      { name: "sessionId", in: "path", type: "string", required: true, description: "Decided application ID." },
      { name: "outcome", in: "body", type: "string", required: true, description: "Post-decision outcome key." },
      { name: "occurredAt", in: "body", type: "ISO timestamp", required: true, description: "Event timestamp." },
    ],
    requestExample: `{
  "outcome": "invited",
  "occurredAt": "2026-12-08T15:00:00Z"
}`,
    sdkExample: `await serverClient.reportOutcome(sessionId, { outcome: "invited", occurredAt: new Date().toISOString() })`,
    responseExample: `{ "recorded": true }`,
    statuses: [
      { code: 201, meaning: "Outcome recorded" },
      { code: 200, meaning: "Duplicate timestamp ignored" },
    ],
  },
  {
    id: "cohorts-list",
    group: "applications",
    method: "GET",
    path: "/v1/cohorts",
    summary: "List round cohorts",
    description: "Lists ballot pools, guaranteed places, and winner cohorts configured for the project.",
    scope: "applications",
    operationId: "listCohorts",
    sdkExample: `const { cohorts } = await serverClient.listCohorts()`,
    responseExample: `{ "cohorts": [] }`,
    statuses: [{ code: 200, meaning: "Cohorts returned" }],
  },
  {
    id: "cohorts-add-members",
    group: "applications",
    method: "POST",
    path: "/v1/cohorts/{cohortId}/members",
    summary: "Place approved applicants in a cohort",
    description: "Assigns approved session IDs to a target cohort and emits `application.allocated`.",
    scope: "applications",
    operationId: "addToCohort",
    parameters: [
      { name: "cohortId", in: "path", type: "uuid", required: true, description: "Target cohort UUID." },
      { name: "sessionIds", in: "body", type: "string[]", required: true, description: "Approved session IDs to allocate." },
    ],
    requestExample: `{
  "sessionIds": ["550e8400-e29b-41d4-a716-446655440000"]
}`,
    sdkExample: `await serverClient.addToCohort(cohortId, { sessionIds })`,
    responseExample: `{ "placed": 1, "unknown": [] }`,
    statuses: [
      { code: 200, meaning: "Applicants placed" },
      { code: 409, meaning: "Cohort full" },
      { code: 422, meaning: "Unapproved applicant" },
    ],
  },
]
