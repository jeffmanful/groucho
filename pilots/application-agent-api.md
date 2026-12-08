# Groucho application agent API

Proposal · COLORS Admin pilot

COLORS Admin sends a small projection of each submission to Groucho. Groucho matches across submissions in the same project and returns evidence that a curator can confirm or dismiss. The first pilot adds a related-submission badge to the existing queue and a review panel to the submission detail page. The website form and the curator's approval workflow continue through their existing entry points.

## API boundary

Use a new `/v1/submissions` resource for externally managed intake. Today `/v1/applications` uses Groucho session IDs and exposes assessment, decision and correction workflows. `/v1/entries` can accept form-only entries, but creates a session, requires email and deduplicates retries by session key. The external resource needs updates, independent retention and a subject such as an artist who may differ from the submitter. [Application review guide](../docs/client-decision-workspace.md) · [Existing form entry route](../app/v1/entries/route.ts)

Every pilot route requires a new project-bound `submissions` bearer key. Derive the organisation and project from the key. The trusted COLORS server authenticates the curator using its existing roles and supplies an opaque actor ID for review history. The browser calls COLORS Admin through its existing session. Configure directives in Groucho on the project. Integration callers submit data and review feedback.

| Method and path | Purpose |
| --- | --- |
| `PUT /v1/submissions/{externalId}` | Upsert a full source snapshot. Return `202` once the snapshot and its job are durable. An identical replay returns `200` and current processing status. |
| `GET /v1/submissions?externalId=123&externalId=456` | Batch badge lookup for the visible queue. Return one item per requested ID, with processing state, number of related submissions and pending finding count. Cap at 50 IDs and chunk larger queue pages. |
| `GET /v1/submissions/{externalId}/findings` | Get the current findings, matched source IDs and evidence. Return current processing state even before findings exist. Use an opaque cursor for finding pages and bound included evidence and related records. |
| `PUT /v1/submissions/{externalId}/findings/{findingId}/reviews/{reviewId}` | Append a curator response using a client-generated UUID. Return `201` on creation or `200` on an identical retry. Require the finding revision for a new review. |
| `DELETE /v1/submissions/{externalId}` | Erase the Groucho copy and invalidate derived findings. Return `204` on completion, including retries. The host manages deletion of its source record. |

Use a string ID for each host record. For COLORS this is the existing submission number encoded as a string. A project has one connected intake source in the pilot. Use `401` for unknown or revoked keys, `403` for a recognised key with the wrong scope, `404` for inaccessible detail records, `409` for conflicting replays or stale writes, `410` for an upsert blocked by an erasure marker, and `429` with `Retry-After` for throttling. On batch reads, absent IDs return `not_synced` so the UI can distinguish unknown data from a successful check with zero matches.

### Sync example

`PUT /v1/submissions/123`

```json
{
  "sourceVersion": 7,
  "submittedAt": "2026-12-01T10:15:00Z",
  "status": "active",
  "subject": {
    "name": "Example Artist",
    "profiles": [
      { "platform": "instagram", "url": "https://www.instagram.com/exampleartist/" }
    ],
    "hostArtistId": "artist-24"
  },
  "works": [
    { "title": "Example Track", "url": "https://example.com/tracks/one" }
  ]
}
```

Return `externalId`, `sourceVersion` and `processingStatus` (`pending`, `ready`, `failed` or `inactive`). The adapter assigns an increasing positive integer per external ID when its projected data changes. Replaying an earlier version or reusing a version with different content returns `409`. Archived records can supply historical context and surface as archived in a related list. Their own badge status is inactive. The pilot sends artist metadata and track links. Contact details, reviews, private notes and audio files stay in COLORS.

### Finding and review example

`GET /v1/submissions/123/findings`

```json
{
  "externalId": "123",
  "sourceVersion": 7,
  "processingStatus": "ready",
  "findings": [
    {
      "id": "finding-example-1",
      "revision": 2,
      "directive": { "id": "group-related-artists", "revision": 1 },
      "type": "related_artist_submissions",
      "reviewStatus": "pending",
      "relatedExternalIds": ["456"],
      "evidence": [
        { "kind": "shared_artist_profile", "externalIds": ["123", "456"], "value": "https://www.instagram.com/exampleartist/" }
      ],
      "repeatedWorks": [],
      "newWorks": []
    }
  ],
  "nextCursor": null
}
```

A review request carries `findingRevision`, `actorId`, `action` (`confirm` or `dismiss`) and an optional short reason. Confirming applies to the related entries shown for that revision. Dismissing has the same scope and suppresses the same evidence on reruns. If a member or the supporting evidence changes materially, existing feedback still applies to the unchanged links and any new or changed link needs its own review. Retry lookup happens before the revision check so an accepted review can be replayed after the finding advances. Preserve review history. A stale-revision response prompts COLORS to reload the panel. During the pilot neither action changes host artist links, merges records, sends messages or changes a curation decision.

## Where it fits in Groucho

| Area | Proposed change |
| --- | --- |
| Routes and SDK | Add route handlers under `app/v1/submissions` and server SDK methods generated from the contract in [OpenAPI](../docs/api/openapi.yaml). Keep the browser SDK and applicant relays out of this integration. |
| Permissions | Reuse hashed project keys and key rotation. Extend the scope parser, database constraint, admin key UI and scoped resolver. Audit routes using the permissive [project resolver](../lib/project-resolution.ts) before issuing the new key. Gate session and entry routes against the new scope so a submissions key cannot use legacy routes. Verify access in both directions. [Current scope definitions](../lib/api-key-scopes.ts) |
| Persistence | Use service-only submission snapshots, jobs, findings and reviews keyed by project, with parent references constrained to that project. Reuse the project settings/audit pattern for a versioned `submission_directives` configuration. Keep reviewer objectives advisory. [Review objective](../lib/project-review-objective.ts) · [Supabase API access controls](https://supabase.com/docs/guides/api/securing-your-api) |
| Processing | Use a separate submission job queue with the same durable retry and lease pattern as [session completion](../lib/session-completion-jobs.ts). Commit snapshot and job together. Record which directive revision ran. A worker must recheck source versions, active directive revision and deletions before committing. Recompute affected findings on both sides when an entry changes or disappears, including entries that previously matched and entries that now match. Hide invalidated findings until recomputed. |
| Retention | Apply a project retention rule to the external projection. Invalidate or scrub evidence references, job payloads and review details that carry erased information. Use a minimal keyed replay marker to reject late deliveries during the agreed retry window, with the host responsible for stopping export of erased IDs. Reuse the existing [session privacy operations](../docs/session-privacy-operations.md) as a design reference. |
| Delivery | For the pilot, COLORS reads queue summaries in batches and fetches findings on panel open. Add a signed `submission.findings_updated` event if push invalidation or a separate inbox needs it. Use the existing signing/retry pattern with a dedicated payload reference and explicit opt-in. Include an event ID, affected external IDs and a version or timestamp. The receiver re-fetches authorised results and handles retries or delivery out of order. [Webhook event registry](../lib/webhook-events.ts) · [Delivery dispatcher](../lib/verdict-webhook.ts) |

Enable one typed directive for the pilot, **Group related artists**. Use the same model later for tasks such as flagging a missing track link. Match strong identifiers first, such as a trusted host artist ID or a canonical artist profile. A shared track can show repeat material and strengthen a candidate supported by other evidence. A same-name artist or shared collaboration stays a candidate for review. Keep weak links from joining otherwise unrelated groups. Start with deterministic matching and explainable candidate rules. Consider model-assisted comparison only if the reviewed sample shows where those rules fall short. The pilot does not fetch or play submitted URLs and cannot attest that a submitter represents an artist.

## COLORS adapter and rollout

1. **Locate the live writer.** The checked-in COLORS Admin queue reads existing submissions. The production writer and its update/deletion hooks still need verification. Where the writer supports it, emit durable sync work after the source commit. Otherwise, run a server-side reconciler against the source of record with a stable checkpoint, track changes to linked artist and social records as well as the base row, and explicitly reconcile deletions. Both paths feed the same versioned projection.
2. **Connect the current review screens.** Extend the authenticated queue data loader with a batched lookup. On the submission page, load findings on demand and send curator responses through a host server action. Render pending checks separately from zero matches. If Groucho times out, the original queue, listening and review actions stay usable. Keep the first UI behind a COLORS project flag.
3. **Rehearse on fixtures, then backfill in shadow mode.** Test stale and repeated updates, worker retry races, prior dismissals, cross-project access, curator edit races and delete/replay behavior. Run the Didi B scenario against records the team can verify, plus unrelated same-name artists, artist representatives, collaborations and legitimate resubmissions with new tracks.
4. **Open live suggestions to curators.** Track confirmed suggestions, false groupings, missed groups, time to inspect a burst and ingestion lag. Compare against the existing queue workflow. Consider a dedicated Groucho page once there are enough findings across the queue to make a shared inbox useful.

Before implementation, verify the source writer, the pilot data scope and retention window. Add the routes to the public contract and regenerate SDK types when the implementation lands.
