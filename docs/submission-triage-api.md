# Submission triage API & SDK

Reviewed against repository source on 8 December 2026.

Groucho's Submission Triage API accepts a client's batch of pending submissions, learns the project's data shape and triage rules, detects **collisions** (duplicates), **related groups**, and **possible spam** (bursts, shared submitter hashes, copy-paste bios, bio name mentions), persists curator actions (**squash**, **flag**, **note**, **dismiss**), and returns both artist-labeled findings and a cleaned queue projection.

- **API contract**: [`docs/api/openapi.yaml`](api/openapi.yaml)
- **Server engine & handlers**: [`lib/submission-triage/`](../lib/submission-triage/engine.ts)
- **Public HTTP routes**: [`app/v1/submissions/triage/`](../app/v1/submissions/triage/analyze/route.ts)
- **SDK package**: [`@groucho-gatekeeper/sdk`](../packages/sdk/README.md)

Status note: all `/v1/submissions/triage/*` endpoints and `@groucho-gatekeeper/sdk` triage exports described below are implemented and locally tested in this repository; host adoption requires applying the migrations and publishing/installing an updated SDK build.

---

## 1. Privacy & data ownership model

Groucho is designed so client admin dashboards (such as `colors-admin`) keep **full ownership of artist emails and submission rows**, while Groucho never stores or sends raw PII to LLMs:

1. **Client-side PII hashing before transit (recommended)**: Calling [`prepareSubmissionsForTriage()`](../packages/sdk/src/triage.ts) (enabled by default in `useSubmissionTriage`) clones rows in memory and replaces sensitive fields (`email`, `submitterEmail`, `phone`, etc.) with deterministic one-way hashes (`hashed:<16-hex>`). Your dashboard keeps the original rows with real emails in memory/DB.
2. **Server-side defense in depth**: Even if raw emails are sent to `/analyze` or `/discover`, [`candidates.ts`](../lib/submission-triage/candidates.ts) and [`shape.ts`](../lib/submission-triage/shape.ts) replace `submitter` / email-shaped values with opaque tokens (`submitter #<hash>`) and run `redactPiiInText()` on free-text bios and labels before building `evidence`, AI projections, or persisted `submission_triage_runs` rows.
3. **Ephemeral `includeCleanedRecords`**: When `includeCleanedRecords: true` is passed to `POST /v1/submissions/triage/analyze`, cleaned records are computed in memory and returned only in that HTTP response — never stored in Postgres.
4. **Join back on your dashboard**: [`applyTriageToSubmissions()`](../packages/sdk/src/triage.ts) merges Groucho's `submissionStatuses` / `actions` / `cleanedQueue` back onto your full typed rows by ID, keeping real emails on both kept entries and `squashedRows`.

---

## 2. Authentication, scopes & database migrations

### API key scope
Every `/v1/submissions/triage/*` endpoint requires a project API key with the **`submissions`** scope:

```http
Authorization: Bearer gk_live_...
```

- **Bidirectional scope isolation** ([`lib/api-key-scopes.ts`](../lib/api-key-scopes.ts)): A `submissions` key cannot call `/v1/sessions/*`, `/v1/entries`, `/v1/applications/*`, or `/v1/cohorts/*` (`403`), and `conversations` / `applications` keys cannot call `/v1/submissions/triage/*` (`403`).
- Never expose a `submissions` API key in browser bundles or `NEXT_PUBLIC_*` environment variables. Put it behind a same-origin admin relay using `createGrouchoTriageRelay`.

### Rate limits & headers
- All `/v1/submissions/triage/*` responses set `Cache-Control: no-store`.
- Requests are rate-limited per API key (`GROUCHO_RL_SUBMISSIONS_PER_MINUTE`, default `120` requests/minute). Exceeding the limit returns `429` JSON `{ "error": "Rate limit exceeded" }` with a `Retry-After` header in seconds.

### Required database migrations
Apply both migrations in order before enabling triage routes:
1. [`20261208100000_submission_triage.sql`](../supabase/migrations/20261208100000_submission_triage.sql) — `submission_triage_configs`, `submission_triage_dismissals`, and `submission_triage_runs`.
2. [`20261208110000_submission_triage_actions.sql`](../supabase/migrations/20261208110000_submission_triage_actions.sql) — `submission_triage_actions` (squash, flag, note audit log).

---

## 3. Endpoint reference

Base path: `/v1/submissions/triage`

| Method | Path | Purpose | Status codes |
| --- | --- | --- | --- |
| `GET` | `/config` | Fetch saved schema mapping, rules, and clarifying questions | `200`, `401`, `403`, `429` |
| `PUT` | `/config` | Save or update field roles, rules, ID/timestamp fields, or question answers | `200`, `400`, `401`, `403`, `429` |
| `POST` | `/discover` | Inspect up to 50 sample rows, map fields with AI/heuristics, generate questions | `200`, `400`, `401`, `403`, `429` |
| `POST` | `/analyze` | Triage a batch (up to 2,000 rows), return findings + `cleanedQueue` | `200`, `400`, `401`, `403`, `429` |
| `GET` | `/runs` | Load latest/recent saved runs (`?limit=1..20`), actions, and `submissionStatuses` | `200`, `401`, `403`, `429` |
| `GET` | `/actions` | List all squash/flag/note actions plus reduced `submissionStatuses` | `200`, `401`, `403`, `429` |
| `POST` | `/actions` | Record a `squash`, `flag`, or `note` action; returns updated `submissionStatuses` | `201`, `400`, `401`, `403`, `429` |
| `PATCH` | `/actions/{actionId}` | Update `primarySubmissionId`, `flag`, or `note` on an action | `200`, `400`, `404`, `401`, `403`, `429` |
| `DELETE` | `/actions/{actionId}` | Undo a triage action (`204` empty body) | `204`, `404`, `401`, `403`, `429` |
| `GET` | `/dismissals` | List dismissed finding fingerprints | `200`, `401`, `403`, `429` |
| `POST` | `/dismissals` | Dismiss a finding so future runs suppress it (`201` new, `200` existing) | `201`, `200`, `400`, `401`, `403`, `429` |
| `DELETE` | `/dismissals/{dismissalId}` | Remove a dismissal (`204` empty body) | `204`, `404`, `401`, `403`, `429` |

---

### A. Schema discovery & configuration

#### `POST /v1/submissions/triage/discover`
Inspects up to `50` sample records (supporting `sampleSubmissions` or `submissions`), infers field roles, configures default rules, and returns `0–4` clarifying questions when rules are ambiguous.

- JSON-stringified arrays (e.g. `"tracks": "[\"https://...\"]"`) and mixed handle/URL fields (e.g. `instagram_handle`, `tiktok_handle`, `youtube_handle`) are unwrapped and normalized automatically.
- If `ANTHROPIC_API_KEY` is absent or the model call fails, falls back to deterministic heuristics (`aiDegraded: true`).

**Field roles (`TriageFieldRole`)**

| Role | Matching behavior |
| --- | --- |
| `strong_id` | Exact canonical ID across records (`normalizeStrongId`). |
| `profile_url` | Canonical social/artist profile URL or handle (`instagram.com/...`, `tiktok.com/@...`, `youtube.com/...`). |
| `work_url` | Canonical track/video/release link (strips tracking query params, storefront codes like `/fr/`, `/intl-fr/`, preserves case-sensitive Spotify base62 IDs). |
| `work_title` | Normalized track/work title (matches titles `>= 6` chars). |
| `subject_name` | Artist/subject display name (matched case/spacing/punctuation-insensitively and used for Artist-first UI labels). |
| `submitter` | Submitter email/handle or `hashed:...` token (always masked before persistence or AI prompts). |
| `free_text` | Bio or pitch text (used for identical copy-paste detection and bio artist-mention sweeps; PII redacted before storage/LLM). |
| `status` | Lifecycle status field passed into compact projections. |
| `ignore` | Excluded from clustering (e.g. avatars, view counts, country). |

```bash
curl -X POST https://groucho.example.com/v1/submissions/triage/discover \
  -H "Authorization: Bearer gk_test_sub_example" \
  -H "Content-Type: application/json" \
  -d '{
    "projectContext": "Music submission queue. Duplicate entries should be squashed; returning artists with new tracks may stay grouped.",
    "sampleSubmissions": [
      {
        "id": 101,
        "artist_name": "Artist One",
        "email": "hashed:8f14e45fceea167a",
        "instagram_handle": "@artistone",
        "tracks": "[\"https://open.spotify.com/track/4uLU6hMCjMI75M1A2tKUQC\"]",
        "bio": "Seoul-based producer.",
        "created_at": "2026-12-08T09:00:00Z"
      }
    ],
    "answers": [
      { "questionId": "repeat_subject_new_work", "answer": "Group returning artists with new tracks" }
    ]
  }'
```

**`GET /v1/submissions/triage/config` & `PUT /v1/submissions/triage/config`**
- `GET` returns `{ "config": SubmissionTriageConfig | null }`.
- `PUT` accepts any subset of `{ status, projectContext, idField, timestampField, fields, clarifyingQuestions, rules }`, increments `revision`, and returns `{ "config": SubmissionTriageConfig }`.
- `rules` fields:
  - `allowRepeatSubjectWithNewWork` (`boolean`, default `true`)
  - `allowRepresentativeMultipleSubjects` (`boolean`, default `true`)
  - `burstWindowMinutes` (`1..1440`, default `10`)
  - `burstThreshold` (`2..50`, default `3`)
  - `spamHints`, `collisionHints`, `groupHints` (`string[]`, up to 12 items each)

---

### B. Running triage & hydrating runs

#### `POST /v1/submissions/triage/analyze`
Analyzes `1..2000` submissions against the saved config, suppresses dismissed/resolved clusters, applies curator actions, builds `cleanedQueue`, and persists a PII-free run summary (unless `saveRun: false`).

- Pass `autoDiscover: true` to automatically run schema discovery on the first call, or if incoming records have a completely new column schema that does not overlap the saved config. Otherwise mismatched columns return `400` prompting `/discover` first.
- Set `useAi: false` for deterministic-only triage without LLM cluster review.
- Set `includeCleanedRecords: true` if your integration has no local row store and wants `cleanedRecords` appended ephemerally to the HTTP response.

```bash
curl -X POST https://groucho.example.com/v1/submissions/triage/analyze \
  -H "Authorization: Bearer gk_test_sub_example" \
  -H "Content-Type: application/json" \
  -d '{
    "autoDiscover": true,
    "submissions": [
      {
        "id": 101,
        "artist_name": "Artist One",
        "email": "hashed:8f14e45fceea167a",
        "instagram_handle": "@artistone",
        "tracks": "[\"https://open.spotify.com/track/4uLU6hMCjMI75M1A2tKUQC\"]",
        "created_at": "2026-12-08T09:00:00Z"
      },
      {
        "id": 102,
        "artist_name": "Artist One",
        "email": "hashed:c4ca4238a0b92382",
        "instagram_handle": "artistone",
        "tracks": "[\"https://open.spotify.com/track/4uLU6hMCjMI75M1A2tKUQC\"]",
        "created_at": "2026-12-08T09:02:00Z"
      }
    ]
  }'
```

**Response shape (`SubmissionTriageResult`)**:

```json
{
  "runId": "3f9a1c10-6b6e-4c4b-9e73-92f1e1a0b001",
  "configRevision": 1,
  "generatedAt": "2026-12-08T18:00:00.000Z",
  "summary": {
    "totalSubmissions": 2,
    "candidateClusters": 1,
    "collisionCount": 1,
    "groupCount": 0,
    "possibleSpamCount": 0,
    "suppressedCount": 0,
    "resolvedCount": 0,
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
      "reasoning": "Matched on artist \"Artist One\" and repeated track.",
      "recommendedAction": "Squash all 2 entries into one canonical submission.",
      "submissionIds": ["101", "102"],
      "submissions": [
        { "id": "101", "label": "Artist One", "submittedAt": "2026-12-08T09:00:00Z" },
        { "id": "102", "label": "Artist One", "submittedAt": "2026-12-08T09:02:00Z" }
      ],
      "evidence": [],
      "repeatedWorks": ["https://open.spotify.com/track/4uLU6hMCjMI75M1A2tKUQC"],
      "newWorks": []
    }
  ],
  "groups": [],
  "possibleSpam": [],
  "suppressedFindings": [],
  "resolvedFindings": [],
  "appliedActions": [],
  "submissionStatuses": {},
  "submissionLabels": {
    "101": "Artist One",
    "102": "Artist One"
  },
  "cleanedQueue": {
    "originalCount": 2,
    "keptCount": 2,
    "squashedCount": 0,
    "flaggedCount": 0,
    "keptIds": ["101", "102"],
    "hiddenIds": [],
    "entries": [
      {
        "id": "101",
        "label": "Artist One",
        "submittedAt": "2026-12-08T09:00:00Z",
        "state": "clean",
        "squashedCount": 0,
        "squashedSubmissionIds": [],
        "flags": [],
        "notes": []
      },
      {
        "id": "102",
        "label": "Artist One",
        "submittedAt": "2026-12-08T09:02:00Z",
        "state": "clean",
        "squashedCount": 0,
        "squashedSubmissionIds": [],
        "flags": [],
        "notes": []
      }
    ]
  }
}
```

#### `GET /v1/submissions/triage/runs?limit=1`
Hydrates an admin dashboard on initial load without triggering a new `/analyze` run. Returns:

```json
{
  "latest": { "id": "...", "configRevision": 1, "submissionCount": 2, "summary": {}, "result": {}, "createdBy": "api-key:...", "createdAt": "..." },
  "runs": [ "..." ],
  "actions": [ "..." ],
  "submissionStatuses": { "..." : {} }
}
```

`limit` accepts `1..20` (default `1`).

---

### C. Curator actions (squash, flag, note)

Actions are stored in `submission_triage_actions` and automatically mark matching findings as `resolvedFindings` on future `/analyze` calls.

#### `POST /v1/submissions/triage/actions`
Validates up to `2000` `targetSubmissionIds` per action:
- `actionType: "squash"`: requires at least `2` `targetSubmissionIds` and `primarySubmissionId` inside `targetSubmissionIds`. Optional `flag` (`"spam" | "suspicious" | "duplicate" | "needs_review"`) and `note` (up to `2000` chars).
- `actionType: "flag"`: requires `flag`; optional `note`.
- `actionType: "note"`: requires `note`.

```bash
curl -X POST https://groucho.example.com/v1/submissions/triage/actions \
  -H "Authorization: Bearer gk_test_sub_example" \
  -H "Content-Type: application/json" \
  -d '{
    "fingerprint": "9e1b2c3d4e5f6a7b",
    "findingCategory": "collision",
    "actionType": "squash",
    "primarySubmissionId": "101",
    "targetSubmissionIds": ["101", "102"],
    "flag": "duplicate",
    "note": "Kept earlier submission; merged duplicate."
  }'
```

Response (`201`): returns `{ "action": TriageAction, "submissionStatuses": Record<string, TriageSubmissionStatus> }` so your UI updates all affected rows in one round-trip.

- `GET /v1/submissions/triage/actions` returns `{ actions, submissionStatuses }`.
- `PATCH /v1/submissions/triage/actions/{actionId}` accepts `{ primarySubmissionId?, flag?, note? }` and returns `{ action, submissionStatuses }`.
- `DELETE /v1/submissions/triage/actions/{actionId}` removes the action and returns `204`.

---

### D. Dismissals

- `GET /v1/submissions/triage/dismissals` returns `{ dismissals }`.
- `POST /v1/submissions/triage/dismissals` accepts `{ fingerprint?, category, submissionIds, reason?, actorId? }`. If `fingerprint` is omitted, Groucho computes it canonically from `category` + sorted `submissionIds`. Returns `{ dismissal, created }` (`201` or `200`).
- `DELETE /v1/submissions/triage/dismissals/{dismissalId}` returns `204`.

---

## 4. Integrating an admin dashboard with `@groucho-gatekeeper/sdk`

### Step 1 — Add a server-side admin relay
Keep the `submissions` API key on your Next.js server and gate access with your own admin session check:

```ts
// app/api/groucho/triage/[...path]/route.ts
import { createGrouchoTriageRelay } from "@groucho-gatekeeper/sdk/server"
import { isAdminSession } from "@/lib/auth"

const relay = createGrouchoTriageRelay({
  baseUrl: process.env.GROUCHO_API_BASE_URL!,
  apiKey: process.env.GROUCHO_SUBMISSIONS_API_KEY!,
  authorize: async (req) => isAdminSession(req),
})

export async function GET(req: Request, ctx: { params: Promise<{ path: string[] }> }) {
  return relay(req, (await ctx.params).path)
}
export const POST = GET
export const PUT = GET
export const PATCH = GET
export const DELETE = GET
```

`createGrouchoTriageRelay` only forwards `/v1/submissions/triage/*` paths (`SUBMISSIONS_TRIAGE_PATHS`), strips session cookies, and returns `403` if `authorize` returns `false` (or passes through any custom `Response` returned by `authorize`).

### Step 2 — Headless client usage (server jobs or custom UI)

```ts
import {
  createClient,
  prepareSubmissionsForTriage,
  applyTriageToSubmissions,
} from "@groucho-gatekeeper/sdk"

const client = createClient({ baseUrl: "/api/groucho/triage" })

// 1. Hash emails before sending; hostRows keeps real emails untouched
const safePayload = await prepareSubmissionsForTriage(hostRows, {
  hashFields: ["email"],
  salt: "my-project",
})

// 2. Analyze batch
const triage = await client.triage.analyze({
  submissions: safePayload,
  autoDiscover: true,
})

// 3. Join back onto typed hostRows (preserves email on kept & squashedRows)
const { visibleRows, hiddenRows, counts } = applyTriageToSubmissions(hostRows, {
  result: triage,
})
```

### Step 3 — Drop-in React widgets (`@groucho-gatekeeper/sdk/react`)

Import `@groucho-gatekeeper/sdk/groucho.css` and customize appearance with CSS variables (`--groucho-bg`, `--groucho-surface`, `--groucho-fg`, `--groucho-muted`, `--groucho-border`, `--groucho-accent`, `--groucho-accent-fg`, `--groucho-error`, `--groucho-warning`, `--groucho-success`):

```tsx
"use client"

import "@groucho-gatekeeper/sdk/groucho.css"
import { useState } from "react"
import {
  useSubmissionTriage,
  TriageOverviewBar,
  TriageFindingsPanel,
  TriageRowBadge,
  type TriageOverviewFilter,
} from "@groucho-gatekeeper/sdk/react"

export function SubmissionsAdminPanel({ rows }: { rows: Array<{ id: string; artist_name: string; email: string }> }) {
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
              <td><a href={`mailto:${row.email}`}>{row.email}</a></td>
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
}
```
