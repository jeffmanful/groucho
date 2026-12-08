import { describe, expect, it, vi } from "vitest"
import { inferSchemaAndQuestions } from "@/lib/submission-triage/ai"
import { findCandidateClusters } from "@/lib/submission-triage/candidates"
import { runSubmissionTriage } from "@/lib/submission-triage/engine"
import {
  canonicalizeUrl,
  normalizeName,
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
  parseSubmissionBatch,
  type SubmissionTriageConfig,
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
  })

  it("returns null for bare root social domains so generic links never match", () => {
    expect(canonicalizeUrl("https://instagram.com/")).toBeNull()
    expect(canonicalizeUrl("https://open.spotify.com")).toBeNull()
    expect(canonicalizeUrl("not a url")).toBeNull()
  })

  it("normalizes names and track titles", () => {
    expect(normalizeName("  José   Méndez! ")).toBe("jose mendez")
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

    // Nova UK vs Nova LA -> low-confidence soft group (same name only)
    const novaGroup = result.groups.find(
      (f) => f.submissionIds.includes("sub-109") && f.submissionIds.includes("sub-110"),
    )
    expect(novaGroup).toBeDefined()
    expect(novaGroup?.confidence).toBe("low")

    // Kofi Mensah & Soraia share roster@indie-rep -> NOT flagged when rep rule is enabled
    const repFlagged = [...result.collisions, ...result.groups, ...result.possibleSpam].find(
      (f) => f.submissionIds.includes("sub-111") && f.submissionIds.includes("sub-112"),
    )
    expect(repFlagged).toBeUndefined()
  })

  it("caps high fan-out links without producing a mega-cluster", () => {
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
    expect(clusters[0].submissionIds.length).toBeLessThanOrEqual(25)
    expect(clusters[0].evidence[0].kind).toBe("mass_shared_value")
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
          clusterId: `strong:${computeFindingFingerprint("collision", ["sub-101", "sub-102"])}`,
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
})
