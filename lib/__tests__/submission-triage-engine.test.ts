import { describe, expect, it, vi } from "vitest"
import { inferSchemaAndQuestions } from "@/lib/submission-triage/ai"
import { findCandidateClusters } from "@/lib/submission-triage/candidates"
import { runSubmissionTriage } from "@/lib/submission-triage/engine"
import {
  canonicalizeProfileValue,
  canonicalizeUrl,
  normalizeName,
  normalizeNameKey,
  normalizeTitle,
} from "@/lib/submission-triage/normalize"
import {
  COLORS_SAMPLE_CONTEXT,
  COLORS_SAMPLE_SUBMISSIONS,
} from "@/lib/submission-triage/sample-fixtures"
import {
  heuristicSchemaFromShape,
  inspectSubmissionShape,
} from "@/lib/submission-triage/shape"
import {
  computeFindingFingerprint,
  computePairFingerprint,
} from "@/lib/submission-triage/fingerprints"
import {
  DEFAULT_TRIAGE_RULES,
  MAX_CLUSTER_FANOUT,
  buildCleanedSubmissions,
  computeSubmissionStatuses,
  extractSubmissionLabel,
  parseSubmissionBatch,
  parseTriageActionInput,
  type SubmissionTriageConfig,
  type TriageAction,
  type TriageDismissal,
} from "@/lib/submission-triage/types"

describe("submission triage normalization", () => {
  it("canonicalizes URLs across tracking params, mobile hosts, and YouTube shortlinks", () => {
    expect(canonicalizeUrl("https://www.instagram.com/DidiB/?igsh=abc&utm_source=ig")).toBe(
      "instagram.com/didib",
    )
    expect(canonicalizeUrl("https://m.instagram.com/didib/")).toBe("instagram.com/didib")
    expect(canonicalizeUrl("https://youtu.be/bluehour01?si=xyz")).toBe(
      "youtube.com/watch?v=bluehour01",
    )
    expect(canonicalizeUrl("https://www.youtube.com/watch?v=bluehour01&feature=share")).toBe(
      "youtube.com/watch?v=bluehour01",
    )
    expect(canonicalizeUrl("https://open.spotify.com/intl-fr/artist/12345?si=999")).toBe(
      "open.spotify.com/artist/12345",
    )
    expect(
      canonicalizeUrl(
        "https://open.spotify.com/intl-fr/track/0xkAP7oEuCkdQEss6F9CVK?si=083d8&sci=spotify%3Acard",
      ),
    ).toBe("open.spotify.com/track/0xkAP7oEuCkdQEss6F9CVK")
    expect(
      canonicalizeUrl("https://www.instagram.com/didibofficial?hvrq=MWppYnRhYWM2bHJkZw=="),
    ).toBe("instagram.com/didibofficial")
    expect(canonicalizeUrl("instagram.com/didibofficial?…")).toBe("instagram.com/didibofficial")
    expect(
      canonicalizeUrl(
        "https://music.apple.com/ci/album/free/6825863696?i=6825863697&l=en-GB",
      ),
    ).toBe("music.apple.com/album/free/6825863696?i=6825863697")
    expect(
      canonicalizeUrl(
        "https://music.apple.com/fr/album/free/6825863696?i=6825863697",
      ),
    ).toBe("music.apple.com/album/free/6825863696?i=6825863697")
  })

  it("normalizes mixed handles, @ handle typos, and URLs via canonicalizeProfileValue", () => {
    expect(canonicalizeProfileValue("@didibofficial", "instagram_handle")).toBe(
      "instagram.com/didibofficial",
    )
    expect(
      canonicalizeProfileValue(
        "https://www.instagram.com/didibofficial?fqnt=dzY5OG5tazVzMDdw",
        "instagram_handle",
      ),
    ).toBe("instagram.com/didibofficial")
    expect(canonicalizeProfileValue("@ didib.mojaveli", "tiktok_handle")).toBe(
      "tiktok.com/@didib.mojaveli",
    )
    expect(canonicalizeProfileValue("Didi b", "instagram_handle")).toBe("instagram.com/didib")
    expect(canonicalizeProfileValue("@DidiBKiffnobeatTV", "youtube_handle")).toBe(
      "youtube.com/@didibkiffnobeattv",
    )
  })

  it("returns null for bare root social domains so generic links never match", () => {
    expect(canonicalizeUrl("https://instagram.com/")).toBeNull()
    expect(canonicalizeUrl("https://open.spotify.com")).toBeNull()
    expect(canonicalizeUrl("not a url")).toBeNull()
  })

  it("normalizes names and track titles", () => {
    expect(normalizeName("  José   Méndez! ")).toBe("jose mendez")
    expect(normalizeNameKey("Didi B")).toBe("didib")
    expect(normalizeNameKey("DidiB")).toBe("didib")
    expect(normalizeNameKey("DIDI-B.")).toBe("didib")
    expect(normalizeNameKey("TG")).toBe("tg")
    expect(normalizeTitle("Mojo (Official Audio)")).toBe("mojo")
    expect(normalizeTitle("Blue Hour [Demo]")).toBe("blue hour")
  })
})

describe("submission triage shape inspection & schema Q&A", () => {
  it("inspects nested COLORS objects and redacts emails/phones in sampleShape", () => {
    const parsed = parseSubmissionBatch(COLORS_SAMPLE_SUBMISSIONS)
    expect(parsed.ok).toBe(true)
    if (!parsed.ok) return

    const shape = inspectSubmissionShape(parsed.submissions.map((s) => s.data))
    expect(shape.sampleCount).toBe(COLORS_SAMPLE_SUBMISSIONS.length)
    expect(shape.detectedIdField).toBe("externalId")
    expect(shape.detectedTimestampField).toBe("submittedAt")

    const emailField = shape.fields.find((f) => f.path === "submitterEmail")
    expect(emailField?.valueType).toBe("email")
    expect(emailField?.sampleValues).toEqual(["[redacted-email]"])

    const profilesPath = shape.fields.find((f) => f.path === "subject.profiles[].url")
    expect(profilesPath?.valueType).toBe("url")
  })

  it("uses AI schema inference when provided and incorporates user answers", async () => {
    const parsed = parseSubmissionBatch(COLORS_SAMPLE_SUBMISSIONS)
    if (!parsed.ok) throw new Error("Expected valid sample")
    const records = parsed.submissions.map((s) => s.data)
    const shape = inspectSubmissionShape(records)

    const mockCall = vi.fn(async () => ({
      summary: "COLORS music submission schema with nested artist profiles and works.",
      ready: true,
      idField: "externalId",
      timestampField: "submittedAt",
      fields: [
        { path: "subject.hostArtistId", role: "strong_id", label: "Artist ID", notes: "Host ID" },
        { path: "subject.profiles[].url", role: "profile_url", label: "Profile", notes: "Social" },
        { path: "works[].url", role: "work_url", label: "Work URL", notes: "Track URL" },
        { path: "works[].title", role: "work_title", label: "Track", notes: "Title" },
        { path: "subject.name", role: "subject_name", label: "Artist", notes: "Stage name" },
        { path: "submitterEmail", role: "submitter", label: "Submitter", notes: "Email" },
        { path: "pitch", role: "free_text", label: "Pitch", notes: "Bio/pitch" },
        { path: "status", role: "status", label: "Status", notes: "Active/archived" },
      ],
      rules: {
        ...DEFAULT_TRIAGE_RULES,
        allowRepeatSubjectWithNewWork: true,
        allowRepresentativeMultipleSubjects: true,
      },
      clarifyingQuestions: [],
    }))

    const result = await inferSchemaAndQuestions({
      shape,
      sampleRecords: records,
      projectContext: COLORS_SAMPLE_CONTEXT,
      existingConfig: null,
      answers: [{ questionId: "rep_multiple_artists", answer: "Yes" }],
      organisationId: "org-1",
      projectId: "proj-1",
      callSchema: mockCall,
    })

    expect(result.aiDegraded).toBe(false)
    expect(result.ready).toBe(true)
    expect(result.clarifyingQuestions).toEqual([])
    expect(mockCall).toHaveBeenCalledTimes(1)
  })

  it("falls back gracefully to deterministic heuristics when AI fails", async () => {
    const parsed = parseSubmissionBatch(COLORS_SAMPLE_SUBMISSIONS)
    if (!parsed.ok) throw new Error("Expected valid sample")
    const records = parsed.submissions.map((s) => s.data)
    const shape = inspectSubmissionShape(records)

    const result = await inferSchemaAndQuestions({
      shape,
      sampleRecords: records,
      projectContext: COLORS_SAMPLE_CONTEXT,
      existingConfig: null,
      answers: [],
      organisationId: "org-1",
      projectId: "proj-1",
      callSchema: async () => {
        throw new Error("Anthropic outage")
      },
    })

    expect(result.aiDegraded).toBe(true)
    expect(result.fields.some((f) => f.path === "subject.profiles[].url")).toBe(true)
    expect(result.clarifyingQuestions.length).toBeGreaterThan(0)
  })
})

describe("hybrid submission triage engine", () => {
  function buildSampleConfig(): SubmissionTriageConfig {
    const parsed = parseSubmissionBatch(COLORS_SAMPLE_SUBMISSIONS)
    if (!parsed.ok) throw new Error("Sample invalid")
    const shape = inspectSubmissionShape(parsed.submissions.map((s) => s.data))
    const heuristic = heuristicSchemaFromShape(shape, COLORS_SAMPLE_CONTEXT)
    return {
      organisationId: "org-1",
      projectId: "proj-1",
      revision: 1,
      status: "ready",
      projectContext: COLORS_SAMPLE_CONTEXT,
      idField: heuristic.idField,
      timestampField: heuristic.timestampField,
      fields: heuristic.fields,
      clarifyingQuestions: heuristic.clarifyingQuestions,
      rules: {
        ...heuristic.rules,
        allowRepeatSubjectWithNewWork: true,
        allowRepresentativeMultipleSubjects: true,
        burstThreshold: 3,
        burstWindowMinutes: 10,
      },
      sampleShape: shape,
      updatedBy: "tester@example.test",
    }
  }

  it("classifies collisions, returning-artist groups, spam bursts, same-name ambiguity, and allows reps", async () => {
    const parsed = parseSubmissionBatch(COLORS_SAMPLE_SUBMISSIONS)
    expect(parsed.ok).toBe(true)
    if (!parsed.ok) return
    const config = buildSampleConfig()

    const result = await runSubmissionTriage({
      organisationId: "org-1",
      projectId: "proj-1",
      submissions: parsed.submissions,
      config,
      dismissals: [],
      useAi: false,
      saveRun: false,
    })

    // Didi B duplicate Mojo -> collision
    const didiCollision = result.collisions.find(
      (f) => f.submissionIds.includes("sub-101") && f.submissionIds.includes("sub-102"),
    )
    expect(didiCollision).toBeDefined()
    expect(didiCollision?.confidence).toBe("high")

    // Amara K archived + new track Glass Rain -> group
    const amaraGroup = result.groups.find(
      (f) => f.submissionIds.includes("sub-103") && f.submissionIds.includes("sub-104"),
    )
    expect(amaraGroup).toBeDefined()
    expect(amaraGroup?.newWorks).toContain("https://www.youtube.com/watch?v=glassrain02&si=track")
    expect(amaraGroup?.repeatedWorks).toEqual([])

    // DJ Blitz 4 rapid identical submissions -> possibleSpam
    const blitzSpam = result.possibleSpam.find((f) =>
      ["sub-105", "sub-106", "sub-107", "sub-108"].every((id) => f.submissionIds.includes(id)),
    )
    expect(blitzSpam).toBeDefined()

    // Nova UK vs Nova LA -> low-confidence group with conflicting_identities warning
    const novaGroup = result.groups.find(
      (f) => f.submissionIds.includes("sub-109") && f.submissionIds.includes("sub-110"),
    )
    expect(novaGroup).toBeDefined()
    expect(novaGroup?.confidence).toBe("low")
    expect(novaGroup?.evidence.some((e) => e.kind === "conflicting_identities")).toBe(true)

    // Kofi Mensah & Soraia share roster@indie-rep -> NOT flagged when rep rule is enabled
    const repFlagged = [...result.collisions, ...result.groups, ...result.possibleSpam].find(
      (f) => f.submissionIds.includes("sub-111") && f.submissionIds.includes("sub-112"),
    )
    expect(repFlagged).toBeUndefined()
  })

  it("keeps high fan-out links in one global cluster while capping evidence previews", () => {
    const config = buildSampleConfig()
    const total = MAX_CLUSTER_FANOUT + 15
    const flood = Array.from({ length: total }, (_, idx) => ({
      id: `flood-${idx + 1}`,
      submittedAt: "2026-12-01T10:00:00Z",
      data: {
        externalId: `flood-${idx + 1}`,
        subject: {
          name: `Artist ${idx + 1}`,
          profiles: [{ url: "https://instagram.com/sharedlabel" }],
        },
        works: [{ title: `Track ${idx + 1}`, url: `https://soundcloud.com/a/t-${idx + 1}` }],
      },
    }))

    const clusters = findCandidateClusters(flood, config)
    expect(clusters).toHaveLength(1)
    expect(clusters[0].baselineCategory).toBe("possible_spam")
    expect(clusters[0].submissionIds).toHaveLength(total)
    const massEv = clusters[0].evidence.find((e) => e.kind === "mass_shared_value")
    expect(massEv).toBeDefined()
    expect(massEv?.submissionIds.length).toBeLessThanOrEqual(25)
  })

  it("suppresses previously dismissed findings including pairwise dismissals", async () => {
    const parsed = parseSubmissionBatch(COLORS_SAMPLE_SUBMISSIONS)
    if (!parsed.ok) throw new Error("Sample invalid")
    const config = buildSampleConfig()

    const novaPairFp = computePairFingerprint("group", "sub-109", "sub-110")
    const didiFp = computeFindingFingerprint("collision", ["sub-101", "sub-102"])

    const dismissals: TriageDismissal[] = [
      {
        id: "d-1",
        organisationId: "org-1",
        projectId: "proj-1",
        fingerprint: novaPairFp,
        category: "group",
        submissionIds: ["sub-109", "sub-110"],
        evidenceSignature: null,
        reason: "Different artists in UK and LA",
        actorId: "curator-1",
        createdAt: "2026-12-08T00:00:00Z",
      },
      {
        id: "d-2",
        organisationId: "org-1",
        projectId: "proj-1",
        fingerprint: didiFp,
        category: "collision",
        submissionIds: ["sub-101", "sub-102"],
        evidenceSignature: null,
        reason: "Already handled",
        actorId: "curator-1",
        createdAt: "2026-12-08T00:00:00Z",
      },
    ]

    const result = await runSubmissionTriage({
      organisationId: "org-1",
      projectId: "proj-1",
      submissions: parsed.submissions,
      config,
      dismissals,
      useAi: false,
      saveRun: false,
    })

    expect(result.suppressedFindings).toHaveLength(2)
    expect(
      result.groups.find(
        (f) => f.submissionIds.includes("sub-109") && f.submissionIds.includes("sub-110"),
      ),
    ).toBeUndefined()
    expect(
      result.collisions.find(
        (f) => f.submissionIds.includes("sub-101") && f.submissionIds.includes("sub-102"),
      ),
    ).toBeUndefined()
  })

  it("applies AI cluster assessment and falls back gracefully on AI error", async () => {
    const parsed = parseSubmissionBatch(COLORS_SAMPLE_SUBMISSIONS.slice(0, 4))
    if (!parsed.ok) throw new Error("Sample invalid")
    const config = buildSampleConfig()

    const mockAi = vi.fn(async () => ({
      assessments: [
        {
          clusterId: `cluster:${computeFindingFingerprint("collision", ["sub-101", "sub-102"])}`,
          keep: true,
          category: "collision",
          confidence: "high",
          title: "Duplicate Mojo submission for Didi B",
          reasoning: "Both sub-101 and sub-102 share artist-didi-b and soundcloud.com/didib/mojo.",
          recommendedAction: "Keep sub-101 and archive sub-102.",
        },
      ],
    }))

    const aiResult = await runSubmissionTriage({
      organisationId: "org-1",
      projectId: "proj-1",
      submissions: parsed.submissions,
      config,
      dismissals: [],
      useAi: true,
      saveRun: false,
      callSchema: mockAi,
    })

    expect(aiResult.summary.aiDegraded).toBe(false)
    expect(aiResult.collisions[0]?.title).toBe("Duplicate Mojo submission for Didi B")

    const degradedResult = await runSubmissionTriage({
      organisationId: "org-1",
      projectId: "proj-1",
      submissions: parsed.submissions,
      config,
      dismissals: [],
      useAi: true,
      saveRun: false,
      callSchema: async () => {
        throw new Error("timeout")
      },
    })

    expect(degradedResult.summary.aiDegraded).toBe(true)
    expect(degradedResult.collisions.length).toBeGreaterThan(0)
    expect(degradedResult.groups.length).toBeGreaterThan(0)
  })

  it("validates triage actions, computes statuses, resolves findings, and builds a cleaned queue", async () => {
    expect(
      parseTriageActionInput({
        actionType: "squash",
        primarySubmissionId: "sub-105",
        targetSubmissionIds: ["sub-105"],
      }).ok,
    ).toBe(false)
    expect(
      parseTriageActionInput({
        actionType: "squash",
        primarySubmissionId: "sub-999",
        targetSubmissionIds: ["sub-105", "sub-106"],
      }).ok,
    ).toBe(false)
    expect(parseTriageActionInput({ actionType: "flag", targetSubmissionIds: ["sub-105"] }).ok).toBe(
      false,
    )
    expect(
      parseTriageActionInput({ actionType: "note", targetSubmissionIds: ["sub-105"], note: "  " })
        .ok,
    ).toBe(false)

    const squashAction: TriageAction = {
      id: "act-1",
      organisationId: "org-1",
      projectId: "proj-1",
      fingerprint: null,
      findingCategory: "possible_spam",
      actionType: "squash",
      primarySubmissionId: "sub-105",
      targetSubmissionIds: ["sub-105", "sub-106", "sub-107", "sub-108"],
      squashedSubmissionIds: ["sub-106", "sub-107", "sub-108"],
      flag: "spam",
      note: "Repeated promo blast — squashed into sub-105",
      actorId: "curator-1",
      createdAt: "2026-12-08T10:00:00Z",
      updatedAt: "2026-12-08T10:00:00Z",
    }

    const noteOnlyAction: TriageAction = {
      id: "act-2",
      organisationId: "org-1",
      projectId: "proj-1",
      fingerprint: null,
      findingCategory: "collision",
      actionType: "note",
      primarySubmissionId: null,
      targetSubmissionIds: ["sub-101"],
      squashedSubmissionIds: [],
      flag: null,
      note: "Check with A&R",
      actorId: "curator-1",
      createdAt: "2026-12-08T10:05:00Z",
      updatedAt: "2026-12-08T10:05:00Z",
    }

    const statuses = computeSubmissionStatuses([squashAction, noteOnlyAction])
    expect(statuses["sub-105"]?.state).toBe("kept")
    expect(statuses["sub-105"]?.squashedSubmissionIds).toEqual(["sub-106", "sub-107", "sub-108"])
    expect(statuses["sub-105"]?.flags).toEqual(["spam"])
    expect(statuses["sub-106"]?.state).toBe("squashed")
    expect(statuses["sub-106"]?.squashedInto).toBe("sub-105")
    expect(statuses["sub-101"]?.state).toBe("noted")

    const cleaned = buildCleanedSubmissions(
      COLORS_SAMPLE_SUBMISSIONS,
      [squashAction, noteOnlyAction],
      "externalId",
    )
    expect(cleaned.originalCount).toBe(COLORS_SAMPLE_SUBMISSIONS.length)
    expect(cleaned.squashedCount).toBe(3)
    expect(cleaned.keptCount).toBe(COLORS_SAMPLE_SUBMISSIONS.length - 3)
    const keptEntry = cleaned.cleaned.find((r) => r.externalId === "sub-105") as
      | { _triage?: { state: string; flags: string[]; squashedSubmissionIds: string[] } }
      | undefined
    expect(keptEntry?._triage?.state).toBe("kept")
    expect(keptEntry?._triage?.flags).toEqual(["spam"])
    expect(keptEntry?._triage?.squashedSubmissionIds).toHaveLength(3)
    expect(cleaned.cleaned.find((r) => r.externalId === "sub-106")).toBeUndefined()

    const parsed = parseSubmissionBatch(COLORS_SAMPLE_SUBMISSIONS)
    if (!parsed.ok) throw new Error("Sample invalid")
    const config = buildSampleConfig()
    const result = await runSubmissionTriage({
      organisationId: "org-1",
      projectId: "proj-1",
      submissions: parsed.submissions,
      config,
      dismissals: [],
      actions: [squashAction, noteOnlyAction],
      useAi: false,
      saveRun: false,
    })

    // Squash resolved the DJ Blitz spam cluster, while plain note kept Didi B collision active
    expect(result.possibleSpam).toHaveLength(0)
    expect(result.resolvedFindings.some((r) => r.actionId === "act-1")).toBe(true)
    expect(
      result.collisions.some(
        (f) => f.submissionIds.includes("sub-101") && f.submissionIds.includes("sub-102"),
      ),
    ).toBe(true)
    expect(result.summary.squashedSubmissionsCount).toBe(3)
  })

  it("unifies 6 spammed Didi B submissions with mixed/missing links into ONE global squash cluster", async () => {
    const didiSpamBatch = [
      {
        externalId: "db-1",
        submittedAt: "2026-12-01T08:00:00Z",
        submitterEmail: "fan1@example.test",
        subject: { name: "Didi B", profiles: [{ url: "https://instagram.com/didib" }] },
        works: [{ title: "Mojo", url: "https://soundcloud.com/didib/mojo" }],
      },
      {
        externalId: "db-2",
        submittedAt: "2026-12-01T15:00:00Z",
        submitterEmail: "fan2@example.test",
        subject: { name: "Didi B", profiles: [{ url: "https://open.spotify.com/artist/didib" }] },
        works: [{ title: "En Haut", url: "https://youtu.be/enhaut1" }],
      },
      {
        externalId: "db-3",
        submittedAt: "2026-12-02T09:00:00Z",
        submitterEmail: "fan3@example.test",
        subject: { name: "Didi B" },
        works: [{ title: "Mojo", url: "https://soundcloud.com/didib/mojo?utm_source=x" }],
      },
      {
        externalId: "db-4",
        submittedAt: "2026-12-02T14:00:00Z",
        submitterEmail: "fan4@example.test",
        subject: { name: "Didi B" },
        works: [{ title: "Tala", url: "https://soundcloud.com/didib/tala" }],
      },
      {
        externalId: "db-5",
        submittedAt: "2026-12-03T10:00:00Z",
        submitterEmail: "fan5@example.test",
        subject: { name: "Didi B", profiles: [{ url: "https://youtube.com/@didib" }] },
        works: [{ title: "En Haut", url: "https://www.youtube.com/watch?v=enhaut1" }],
      },
      {
        externalId: "db-6",
        submittedAt: "2026-12-03T18:00:00Z",
        submitterEmail: "fan6@example.test",
        subject: { name: "Didi B" },
        works: [{ title: "Mojo (Live)", url: "https://soundcloud.com/didib/mojo-live" }],
      },
    ]

    const parsed = parseSubmissionBatch(didiSpamBatch)
    expect(parsed.ok).toBe(true)
    if (!parsed.ok) return
    const config = buildSampleConfig()

    const result = await runSubmissionTriage({
      organisationId: "org-1",
      projectId: "proj-1",
      submissions: parsed.submissions,
      config,
      dismissals: [],
      useAi: false,
      saveRun: false,
    })

    const allFindings = [...result.collisions, ...result.groups, ...result.possibleSpam]
    expect(allFindings).toHaveLength(1)
    expect(result.possibleSpam).toHaveLength(1)
    expect(result.possibleSpam[0].submissionIds).toEqual([
      "db-1",
      "db-2",
      "db-3",
      "db-4",
      "db-5",
      "db-6",
    ])
    expect(result.possibleSpam[0].evidence.some((e) => e.kind === "conflicting_identities")).toBe(
      false,
    )
  })

  it("handles real-shape COLORS export (JSON-stringified tracks, Postgres timestamps, handle fields, and fan-named entries)", async () => {
    const sharedBio =
      "Didi B (Bassa Zerehoue Diyilem) is one of Francophone Africa's biggest hip-hop stars, singer, rapper, songwriter and producer. He is a pioneer of Ivorian rap."

    const realShapeBatch = [
      {
        id: 6095,
        artist_name: "29Mako",
        bio: "29Mako is a South Florida-based artist, songwriter, and producer.",
        created_at: "2026-12-08 06:37:55.053+00",
        email: "mako@example.test",
        youtube_handle: "29Mako",
        tiktok_handle: "29Mako",
        instagram_handle: "29Mako",
        spotify_followers: null,
        tracks: '["https://youtu.be/rEN2AW8AxsY?is=SHvKUB","https://youtu.be/aXk4jJFdGbw?is=Jm6dy"]',
      },
      {
        id: 6094,
        artist_name: "Lennox WT",
        bio: "Alt-pop artist from Olean, New York.",
        created_at: "2026-12-08 04:12:25.787+00",
        email: "lennox@example.test",
        youtube_handle: "",
        tiktok_handle: "@thelennoxwt",
        instagram_handle: "@thelennoxwt",
        spotify_followers: null,
        tracks: '["https://open.spotify.com/track/2arPU89oDqeqEce1vzP5XF"]',
      },
      {
        id: 6088,
        artist_name: "Didi b",
        bio: sharedBio,
        created_at: "2026-12-07 13:51:28.773+00",
        email: "fan88@example.test",
        youtube_handle: "Didi b",
        tiktok_handle: "Didi b",
        instagram_handle: "Didi b mojaveli",
        spotify_followers: null,
        tracks: '["https://music.apple.com/fr/album/free/6825863696?i=6825863697"]',
      },
      {
        id: 6071,
        artist_name: "Didi B",
        bio: sharedBio,
        created_at: "2026-12-07 00:51:29.513+00",
        email: "fan71@example.test",
        youtube_handle: "https://youtube.com/@didibkiffnobeattv?si=OZ5fccRFk6FLaGvn",
        tiktok_handle: "https://www.tiktok.com/@didib.mojaveli?_r=1&_t=ZS-9C0z4j892f7",
        instagram_handle: "https://www.instagram.com/didibofficial?hvrq=MWppYnRhYWM2bHJkZw==",
        spotify_followers: null,
        tracks: '["https://music.apple.com/ca/album/free/6825863696?i=6825863697&ls"]',
      },
      {
        id: 6068,
        artist_name: "Yeo tenan",
        bio: "J'ecrit cette lettre pour que vous acceptez la demande de mon artiste Didi B.",
        created_at: "2026-12-06 23:17:22.711+00",
        email: "fan68@example.test",
        youtube_handle: "",
        tiktok_handle: "",
        instagram_handle: "",
        spotify_followers: null,
        tracks:
          '["https://open.spotify.com/artist/2FwWGogJ04HZdALWeMxZA4?si=9U4uiMFrQ8ygZkyOkJ4cmQ"]',
      },
      {
        id: 6059,
        artist_name: "Diomande",
        bio: sharedBio,
        created_at: "2026-12-06 21:53:37.302+00",
        email: "fan59@example.test",
        youtube_handle: "https://youtube.com/@didibkiffnobeattv?si=14ZQAP_lS_YfIwa4",
        tiktok_handle: "",
        instagram_handle: "https://www.instagram.com/didibofficial?fqnt=dzY5OG5tazVzMDdw",
        spotify_followers: null,
        tracks: '["https://open.spotify.com/track/0A6Tr9VkkKrvn7606eJvmp?si=Un3ccqNm"]',
      },
      {
        id: 6053,
        artist_name: "Fousseni",
        bio: "Didi B",
        created_at: "2026-12-06 21:47:05.378+00",
        email: "fan53@example.test",
        youtube_handle: "@DidiBKiffnobeatTV",
        tiktok_handle: "@ didib.mojaveli",
        instagram_handle: "@didibofficial",
        spotify_followers: null,
        tracks: '["Didi B"]',
      },
      {
        id: 6052,
        artist_name: "Didi b",
        bio: "Je veux que mon artiste didi b passe a Colors",
        created_at: "2026-12-06 21:42:39.048+00",
        email: "fan52@example.test",
        youtube_handle: "Didi b",
        tiktok_handle: "Didi b",
        instagram_handle: "Didi b",
        spotify_followers: null,
        tracks:
          '["https://open.spotify.com/artist/2FwWGogJ04HZdALWeMxZA4?si=giSpCDskSVmCm8d_DFSoAw"]',
      },
      {
        id: 6046,
        artist_name: "Didi B",
        bio: sharedBio,
        created_at: "2026-12-06 21:28:28.101+00",
        email: "fan46@example.test",
        youtube_handle: "https://youtube.com/@didibkiffnobeattv?si=BglVt4bCUc7clSTK",
        tiktok_handle: "https://www.tiktok.com/@didib.mojaveli?_r=1&_t=ZN-9C0lGBTcQmx",
        instagram_handle: "https://www.instagram.com/didibofficial?bqrl=cXp0Z3Y1Y2YzZ2o1",
        spotify_followers: null,
        tracks: '["https://open.spotify.com/track/0A6Tr9VkkKrvn7606eJvmp?si=TvKgyq2HQp"]',
      },
    ]

    const parsed = parseSubmissionBatch(realShapeBatch)
    expect(parsed.ok).toBe(true)
    if (!parsed.ok) return

    const shape = inspectSubmissionShape(parsed.submissions.map((s) => s.data))
    expect(shape.detectedIdField).toBe("id")
    expect(shape.detectedTimestampField).toBe("created_at")

    const heuristic = heuristicSchemaFromShape(shape, COLORS_SAMPLE_CONTEXT)
    expect(heuristic.fields.find((f) => f.path === "tracks")?.role).toBe("work_url")
    expect(heuristic.fields.find((f) => f.path === "instagram_handle")?.role).toBe("profile_url")

    const config: SubmissionTriageConfig = {
      organisationId: "org-1",
      projectId: "proj-1",
      revision: 1,
      status: "ready",
      projectContext: COLORS_SAMPLE_CONTEXT,
      idField: heuristic.idField,
      timestampField: heuristic.timestampField,
      fields: heuristic.fields,
      clarifyingQuestions: [],
      rules: heuristic.rules,
      sampleShape: shape,
      updatedBy: "tester@example.test",
    }

    const result = await runSubmissionTriage({
      organisationId: "org-1",
      projectId: "proj-1",
      submissions: parsed.submissions,
      config,
      dismissals: [],
      useAi: false,
      saveRun: false,
    })

    const allFindings = [...result.collisions, ...result.groups, ...result.possibleSpam]
    expect(allFindings).toHaveLength(1)
    expect(result.possibleSpam).toHaveLength(1)
    // All 7 Didi B campaign rows (including Yeo tenan 6068, Diomande 6059, Fousseni 6053) unified into one cluster
    expect(result.possibleSpam[0].submissionIds).toEqual([
      "6088",
      "6071",
      "6068",
      "6059",
      "6053",
      "6052",
      "6046",
    ])
    expect(result.possibleSpam[0].evidence.some((e) => e.kind === "conflicting_identities")).toBe(
      false,
    )
    // Submission labels map every entry to its artist/display name while keeping IDs intact
    expect(result.submissionLabels?.["6088"]).toBe("Didi b")
    expect(result.submissionLabels?.["6071"]).toBe("Didi B")
    expect(result.submissionLabels?.["6068"]).toBe("Yeo tenan")
    expect(result.submissionLabels?.["6095"]).toBe("29Mako")
    expect(result.possibleSpam[0].submissions?.find((s) => s.id === "6068")?.label).toBe(
      "Yeo tenan",
    )
    expect(result.possibleSpam[0].submissions?.find((s) => s.id === "6088")?.label).toBe("Didi b")
    // Unique artists 6095 (29Mako) and 6094 (Lennox WT) have zero false positives
    expect(allFindings.some((f) => f.submissionIds.includes("6095"))).toBe(false)
    expect(allFindings.some((f) => f.submissionIds.includes("6094"))).toBe(false)
  })

  it("extracts artist display labels from configured subject paths and common keys", async () => {
    expect(
      extractSubmissionLabel(
        { id: 1, artist_name: "Nomadisse", subject: { name: "Alt" } },
        ["subject.name"],
      ),
    ).toBe("Alt")
    expect(extractSubmissionLabel({ id: 2, artist_name: "Lennox WT" })).toBe("Lennox WT")
    expect(extractSubmissionLabel({ id: 3, subject: { name: "Summer Joy" } })).toBe("Summer Joy")
    expect(extractSubmissionLabel({ id: 4 })).toBeNull()

    // Dominant subject name wins the finding title even when a fan-named row appears first
    const fanFirstBatch = [
      {
        id: "f-1",
        artist_name: "Fan Supporter",
        bio: "Please pick my artist Didi B for COLORS!",
        created_at: "2026-12-07 10:00:00+00",
        tracks: '["https://open.spotify.com/track/0A6Tr9VkkKrvn7606eJvmp"]',
      },
      {
        id: "f-2",
        artist_name: "Didi B",
        bio: "Hip hop artist",
        created_at: "2026-12-07 10:01:00+00",
        tracks: '["https://open.spotify.com/track/0A6Tr9VkkKrvn7606eJvmp"]',
      },
      {
        id: "f-3",
        artist_name: "Didi B",
        bio: "Hip hop artist",
        created_at: "2026-12-07 10:02:00+00",
        tracks: '["https://open.spotify.com/track/0A6Tr9VkkKrvn7606eJvmp"]',
      },
    ]
    const parsed = parseSubmissionBatch(fanFirstBatch)
    if (!parsed.ok) throw new Error("Expected valid batch")
    const shape = inspectSubmissionShape(parsed.submissions.map((s) => s.data))
    const heuristic = heuristicSchemaFromShape(shape, COLORS_SAMPLE_CONTEXT)
    const result = await runSubmissionTriage({
      organisationId: "org-1",
      projectId: "proj-1",
      submissions: parsed.submissions,
      config: {
        organisationId: "org-1",
        projectId: "proj-1",
        revision: 1,
        status: "ready",
        projectContext: COLORS_SAMPLE_CONTEXT,
        idField: heuristic.idField,
        timestampField: heuristic.timestampField,
        fields: heuristic.fields,
        clarifyingQuestions: [],
        rules: heuristic.rules,
        sampleShape: shape,
        updatedBy: "tester@example.test",
      },
      dismissals: [],
      useAi: false,
      saveRun: false,
    })

    const finding = [...result.collisions, ...result.groups, ...result.possibleSpam][0]
    expect(finding?.title).toContain("Didi B")
    expect(finding?.submissions?.map((s) => [s.id, s.label])).toEqual([
      ["f-1", "Fan Supporter"],
      ["f-2", "Didi B"],
      ["f-3", "Didi B"],
    ])
    expect(result.submissionLabels).toEqual({
      "f-1": "Fan Supporter",
      "f-2": "Didi B",
      "f-3": "Didi B",
    })
  })

  it("never stores or forwards raw emails to LLM projections while building cleanedQueue", async () => {
    const rawBatch = [
      {
        id: "p-1",
        artist_name: "Artist Alpha",
        email: "alpha-secret@example.test",
        bio: "Contact alpha-secret@example.test or +1 555-234-5678 for bookings across Europe and North America.",
        created_at: "2026-12-08T10:00:00Z",
        tracks: '["https://open.spotify.com/track/alpha1"]',
      },
      {
        id: "p-2",
        artist_name: "Artist Alpha",
        email: "alpha-secret@example.test",
        bio: "Contact alpha-secret@example.test or +1 555-234-5678 for bookings across Europe and North America.",
        created_at: "2026-12-08T10:01:00Z",
        tracks: '["https://open.spotify.com/track/alpha1"]',
      },
      {
        id: "p-3",
        artist_name: "Artist Beta",
        email: "beta-secret@example.test",
        bio: "Indie soul vocalist from Toronto.",
        created_at: "2026-12-08T10:05:00Z",
        tracks: '["https://open.spotify.com/track/beta1"]',
      },
    ]

    const parsed = parseSubmissionBatch(rawBatch)
    if (!parsed.ok) throw new Error("Expected valid batch")
    const shape = inspectSubmissionShape(parsed.submissions.map((s) => s.data))
    const heuristic = heuristicSchemaFromShape(shape, COLORS_SAMPLE_CONTEXT)
    const config: SubmissionTriageConfig = {
      organisationId: "org-1",
      projectId: "proj-1",
      revision: 1,
      status: "ready",
      projectContext: COLORS_SAMPLE_CONTEXT,
      idField: heuristic.idField,
      timestampField: heuristic.timestampField,
      fields: heuristic.fields,
      clarifyingQuestions: [],
      rules: {
        ...heuristic.rules,
        allowRepresentativeMultipleSubjects: false,
      },
      sampleShape: shape,
      updatedBy: "tester@example.test",
    }

    const capturedPayloads: string[] = []
    const spyAi = vi.fn(async (opts: { userContent: string }) => {
      capturedPayloads.push(opts.userContent)
      return { assessments: [] }
    })

    const result = await runSubmissionTriage({
      organisationId: "org-1",
      projectId: "proj-1",
      submissions: parsed.submissions,
      config,
      dismissals: [],
      actions: [
        {
          id: "act-squash-alpha",
          organisationId: "org-1",
          projectId: "proj-1",
          fingerprint: null,
          findingCategory: "collision",
          actionType: "squash",
          primarySubmissionId: "p-1",
          targetSubmissionIds: ["p-1", "p-2"],
          squashedSubmissionIds: ["p-2"],
          flag: "duplicate",
          note: "Merged Alpha",
          actorId: "curator@example.test",
          createdAt: "2026-12-08T10:10:00Z",
          updatedAt: "2026-12-08T10:10:00Z",
        },
      ],
      useAi: true,
      saveRun: false,
      callSchema: spyAi,
    })

    // Raw emails never appear in result or evidence or LLM payloads
    const serializedResult = JSON.stringify(result)
    expect(serializedResult).not.toContain("alpha-secret@example.test")
    expect(serializedResult).not.toContain("beta-secret@example.test")
    expect(serializedResult).not.toContain("555-234-5678")

    // Verify cleanedQueue structure preserves artist labels and drops p-2
    expect(result.cleanedQueue).toEqual({
      originalCount: 3,
      keptCount: 2,
      squashedCount: 1,
      flaggedCount: 1,
      keptIds: ["p-1", "p-3"],
      hiddenIds: ["p-2"],
      entries: [
        expect.objectContaining({
          id: "p-1",
          label: "Artist Alpha",
          state: "kept",
          squashedCount: 1,
          squashedSubmissionIds: ["p-2"],
          flags: ["duplicate"],
        }),
        expect.objectContaining({
          id: "p-3",
          label: "Artist Beta",
          state: "clean",
          squashedCount: 0,
          squashedSubmissionIds: [],
          flags: [],
        }),
      ],
    })

    // Re-running without actions so AI actually inspects the cluster must NOT leak email/phone
    const aiPreview = await runSubmissionTriage({
      organisationId: "org-1",
      projectId: "proj-1",
      submissions: parsed.submissions,
      config,
      dismissals: [],
      actions: [],
      useAi: true,
      saveRun: false,
      callSchema: spyAi,
    })
    expect(aiPreview.collisions.length + aiPreview.groups.length + aiPreview.possibleSpam.length).toBeGreaterThan(0)
    expect(capturedPayloads.join(" ")).not.toContain("alpha-secret@example.test")
    expect(capturedPayloads.join(" ")).not.toContain("555-234-5678")

    // Client-hashed tokens (`hashed:...`) match repeat submitters identically to raw emails
    const hashedBatch = rawBatch.slice(0, 2).map((row) => ({
      ...row,
      email: "hashed:0011223344556677",
      bio: "Distinct short bio A",
      tracks: `["https://open.spotify.com/track/unique-${row.id}"]`,
    }))
    const hashedParsed = parseSubmissionBatch(hashedBatch)
    if (!hashedParsed.ok) throw new Error("Expected valid hashed batch")
    const hashedResult = await runSubmissionTriage({
      organisationId: "org-1",
      projectId: "proj-1",
      submissions: hashedParsed.submissions,
      config,
      dismissals: [],
      useAi: false,
      saveRun: false,
    })
    expect(
      [...hashedResult.collisions, ...hashedResult.groups, ...hashedResult.possibleSpam],
    ).toHaveLength(1)
  })

  it("merges 120+ spam-wave entries (spacing variants + bio mentions) into 1 finding with zero overlapping IDs", async () => {
    const wave = Array.from({ length: 120 }, (_, i) => ({
      id: `w-${i + 1}`,
      artist_name: i % 3 === 0 ? "Didi B" : i % 3 === 1 ? "DidiB" : "DIDI-B",
      bio: `Fan submission #${i + 1}`,
      created_at: "2026-12-06 21:30:00.000+00",
      email: `fan${i + 1}@example.test`,
      instagram_handle: i % 2 === 0 ? "@didibofficial" : "",
      tracks: `["https://open.spotify.com/track/track${i % 5}"]`,
    }))

    // Fan-named submission with NO handles and NO shared tracks, only mentioning Didi B in bio
    wave.push({
      id: "w-fan-bio",
      artist_name: "Yeo tenan",
      bio: "J'ecrit cette lettre pour mon artiste Didi B svp",
      created_at: "2026-12-06 23:17:22.711+00",
      email: "fanbio@example.test",
      instagram_handle: "",
      tracks: '["https://open.spotify.com/track/unique-fan-link"]',
    })

    // Legitimate unrelated artist
    wave.push({
      id: "w-unique",
      artist_name: "Calid",
      bio: "Acoustic guitarist from Hamburg.",
      created_at: "2026-12-07 09:48:39.051+00",
      email: "calid@example.test",
      instagram_handle: "thekhalidwardak",
      tracks: '["https://tidal.com/track/502717793/u"]',
    })

    const parsed = parseSubmissionBatch(wave)
    expect(parsed.ok).toBe(true)
    if (!parsed.ok) return

    const shape = inspectSubmissionShape(parsed.submissions.map((s) => s.data))
    const heuristic = heuristicSchemaFromShape(shape, COLORS_SAMPLE_CONTEXT)
    const config: SubmissionTriageConfig = {
      organisationId: "org-1",
      projectId: "proj-1",
      revision: 1,
      status: "ready",
      projectContext: COLORS_SAMPLE_CONTEXT,
      idField: heuristic.idField,
      timestampField: heuristic.timestampField,
      fields: heuristic.fields,
      clarifyingQuestions: [],
      rules: heuristic.rules,
      sampleShape: shape,
      updatedBy: "tester@example.test",
    }

    const result = await runSubmissionTriage({
      organisationId: "org-1",
      projectId: "proj-1",
      submissions: parsed.submissions,
      config,
      dismissals: [],
      useAi: false,
      saveRun: false,
    })

    const allFindings = [...result.collisions, ...result.groups, ...result.possibleSpam]
    expect(allFindings).toHaveLength(1)
    expect(result.possibleSpam[0].submissionIds).toHaveLength(121)
    expect(result.possibleSpam[0].submissionIds).toContain("w-fan-bio")
    expect(result.possibleSpam[0].submissionIds).not.toContain("w-unique")

    // Verify zero submission ID appears in multiple findings
    const seen = new Set<string>()
    for (const f of allFindings) {
      for (const id of f.submissionIds) {
        expect(seen.has(id)).toBe(false)
        seen.add(id)
      }
    }

    // Verify parseTriageActionInput accepts squashing all 121 entries in a single action
    const squashValidation = parseTriageActionInput({
      actionType: "squash",
      primarySubmissionId: result.possibleSpam[0].submissionIds[0],
      targetSubmissionIds: result.possibleSpam[0].submissionIds,
      flag: "spam",
      note: "Global Didi B spam squash",
    })
    expect(squashValidation.ok).toBe(true)
  })
})
