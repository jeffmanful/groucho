import { describe, expect, it, vi, beforeEach, beforeAll, afterAll } from "vitest"
import {
  DEFAULT_APPLICATION_OPENING_MESSAGE,
  DEFAULT_ONBOARDING_EXPERIENCE,
} from "@/lib/project-settings"

// These tests exercise the retired original engine, so they turn it back on. Removed with the engine.
beforeAll(() => { process.env.GROUCHO_LEGACY_ENGINE = "enabled" })
afterAll(() => { delete process.env.GROUCHO_LEGACY_ENGINE })


type FakeRow = Record<string, unknown>

function jsonFromResponse(res: Response) {
  return res.json() as Promise<Record<string, unknown>>
}

vi.mock("@/lib/project-resolution", () => ({
  touchApiKeyLastUsed: vi.fn(),
}))

function makeSupabaseMock(state: {
  sessions: FakeRow[]
  messages: FakeRow[]
  personas: FakeRow[]
}) {
  const chain = {
    _table: "" as string,
    _filters: [] as { col: string; val: unknown }[],
    _updatePayload: null as Record<string, unknown> | null,
    _limit: null as number | null,
    from(table: string) {
      this._table = table
      this._filters = []
      this._updatePayload = null
      this._limit = null
      return this
    },
    select(_cols?: string) {
      return this
    },
    eq(col: string, val: unknown) {
      this._filters.push({ col, val })
      return this
    },
    order(_col: string, _opts?: { ascending?: boolean }) {
      return this
    },
    limit(n: number) {
      this._limit = n
      return this
    },
    maybeSingle: async function () {
      const table = this._table
      let rows = (state as Record<string, FakeRow[]>)[table] ?? []
      rows = rows.filter((row) =>
        this._filters.every((f) => (row as Record<string, unknown>)[f.col] === f.val),
      )
      if (table === "messages" && this._limit) {
        rows = [...rows].reverse().slice(0, this._limit)
      }
      return { data: rows[0] ?? null, error: null }
    },
    insert: function (payload: Record<string, unknown>) {
      const table = this._table
      if (table === "sessions") {
        const id = `s_${state.sessions.length + 1}`
        state.sessions.push({
          ...payload,
          id,
          status: "active",
        })
        return {
          select: () => ({
            single: async () => ({ data: { id }, error: null }),
          }),
        }
      }
      if (table === "messages") {
        const id = `m_${state.messages.length + 1}`
        state.messages.push({ id, ...payload, sent_at: new Date().toISOString() })
        return { select: () => ({ single: async () => ({ data: { id }, error: null }) }) }
      }
      return { select: () => ({ single: async () => ({ data: null, error: null }) }) }
    },
    update(payload: Record<string, unknown>) {
      this._updatePayload = payload
      return this
    },
    then(onFulfilled: (v: { error: null }) => unknown) {
      return Promise.resolve({ error: null }).then(onFulfilled)
    },
  }
  return chain
}

vi.mock("@/lib/supabase", () => {
  const state = {
    sessions: [] as FakeRow[],
    messages: [] as FakeRow[],
    personas: [
      {
        id: "persona1",
        is_active: true,
        is_default: true,
      },
    ],
  }
  return { supabase: makeSupabaseMock(state), __state: state }
})

const customOpening = "Welcome to the door."

describe("startGatekeeperSession", () => {
  beforeEach(async () => {
    const supa = await import("@/lib/supabase")
    const s = (
      supa as unknown as { __state: { sessions: FakeRow[]; messages: FakeRow[] } }
    ).__state
    s.sessions = []
    s.messages = []
  })

  const projectSettings = {
    projectType: "gatekeeper" as const,
    applicationExperience: { opening_message: customOpening },
    flowConfig: null,
    onboardingExperience: { ...DEFAULT_ONBOARDING_EXPERIENCE },
    raw: {},
  }

  it("starts a signal flow with its configured opening choices and without a library persona or demo marker", async () => {
    const { startGatekeeperSession } = await import("@/lib/start-gatekeeper-session")
    const { DEFAULT_SIGNAL_CONVERSATION, projectConversationSettings } = await import("@/lib/project-conversation-config")
    const { normalizeProjectSettings } = await import("@/lib/project-settings")
    const settings = normalizeProjectSettings(projectConversationSettings({ ...DEFAULT_SIGNAL_CONVERSATION, intent: "Understand community involvement", signals: [{ id: "s_community", name: "Community", understanding: "How they take part", evidence: "", examples: [], explore: true, question: "How do you take part?", answerType: "singleSelect", options: ["Hosting", "Joining in"] }] }))
    const res = await startGatekeeperSession({ sessionId: "custom-signals-session", applicantIdentity: { email: "synthetic@example.invalid" }, projectSettings: settings, context: { organisationId: "org1", projectId: "proj1", apiKeyId: null, settings } })
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({ ui: { inputType: "singleSelect", options: ["Hosting", "Joining in"] } })
    const state = (await import("@/lib/supabase") as unknown as { __state: { sessions: FakeRow[]; messages: FakeRow[] } }).__state
    expect(state.sessions[0].persona_id).toBeNull()
    expect(state.messages[0].metadata).toMatchObject({ conversation_choice_key: "s_community" })
    expect((state.messages[0].metadata as FakeRow).demo_simulation).toBeUndefined()
  })

  it("pins the application configuration at startup and retains the existing library persona and review marker", async () => {
    const { startGatekeeperSession } = await import("@/lib/start-gatekeeper-session")
    const { DEFAULT_SIGNAL_CONVERSATION, projectConversationSettings } = await import("@/lib/project-conversation-config")
    const { normalizeProjectSettings } = await import("@/lib/project-settings")
    const application = { ...DEFAULT_SIGNAL_CONVERSATION, intent: "Forum membership", applicationReview: "colors_forum" as const }
    const settings = normalizeProjectSettings({ persona_id: "persona1", ...projectConversationSettings(application) })
    const response = await startGatekeeperSession({ sessionId: "application", applicantIdentity: { email: "synthetic@example.invalid" }, projectSettings: settings, context: { organisationId: "org1", projectId: "proj1", apiKeyId: null, settings } })
    expect(response.status).toBe(200)
    const state = (await import("@/lib/supabase") as unknown as { __state: { sessions: FakeRow[]; messages: FakeRow[] } }).__state
    expect(state.sessions[0].persona_id).toBe("persona1")
    expect(state.messages[0].metadata).toMatchObject({ conversation_engine: "colors_thin_pilot_v1", project_conversation: application })
    expect((state.messages[0].metadata as FakeRow).demo_simulation).toBeUndefined()
  })

  it.each(["artist", "community"] as const)("saves the %s demo audience with email only and shows the authored intro and question", async demoAudience => {
    const { startGatekeeperSession } = await import("@/lib/start-gatekeeper-session")
    const { DEFAULT_SIGNAL_CONVERSATION, projectConversationSettings } = await import("@/lib/project-conversation-config")
    const { normalizeProjectSettings } = await import("@/lib/project-settings")
    const settings = normalizeProjectSettings(projectConversationSettings({
      ...DEFAULT_SIGNAL_CONVERSATION, intent: "Understand Forum participation", applicationReview: "colors_forum",
      openingMessage: "The Forum is a place to discover music together.",
      openingQuestion: "What drew you here?",
    }))
    const response = await startGatekeeperSession({
      sessionId: "authored-demo", applicantIdentity: { email: "guest@example.test" },
      demoSession: true, demoAudience, sharedDemoPreview: true,
      projectSettings: settings, context: { organisationId: "org1", projectId: "proj1", apiKeyId: null, settings },
    })
    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({ message: "The Forum is a place to discover music together.\n\nWhat drew you here?" })
    const state = (await import("@/lib/supabase") as unknown as { __state: { sessions: FakeRow[]; messages: FakeRow[] } }).__state
    expect(state.sessions[0]).toMatchObject({ application_audience: demoAudience, applicant_email: "guest@example.test" })
    expect(state.sessions[0].applicant_details).toBeUndefined()
    expect(state.messages[0].metadata).toMatchObject({ colors_demo_session: true })
  })

  it("opens a default artist demo with an artist question even without an artist profile", async () => {
    const { startGatekeeperSession } = await import("@/lib/start-gatekeeper-session")
    const { ARTIST_APPLICATION_OPENING } = await import("@/lib/artist-application")
    const response = await startGatekeeperSession({
      sessionId: "artist-demo", applicantIdentity: { email: "guest@example.test" },
      demoSession: true, demoAudience: "artist", projectSettings,
      context: { organisationId: "org1", projectId: "proj1", apiKeyId: null, settings: projectSettings },
    })
    expect(await response.json()).toMatchObject({ message: ARTIST_APPLICATION_OPENING })
  })

  it("rejects ticket-access demo projects without creating live sessions", async () => {
    const { startGatekeeperSession } = await import("@/lib/start-gatekeeper-session")
    const settings = { ...projectSettings, projectType: "ticket_access" as const }
    const res = await startGatekeeperSession({
      sessionId: "ticket_demo_session", projectSettings: settings,
      context: { organisationId: "org1", projectId: "proj1", apiKeyId: null, settings },
    })
    expect(res.status).toBe(409)
    const supa = await import("@/lib/supabase")
    const state = (supa as unknown as { __state: { sessions: FakeRow[] } }).__state
    expect(state.sessions).toHaveLength(0)
  })

  it("starts Mo with the four opening answer buttons", async () => {
    const { startGatekeeperSession } = await import("@/lib/start-gatekeeper-session")
    const settings = { ...projectSettings, raw: {
      conversation_engine: "conversation_v1", conversation_profile: "lewisham-social", persona_id: "persona1",
    } }
    const res = await startGatekeeperSession({ sessionId: "mo_opening_choices_12345678",
      applicantIdentity: { email: "applicant@example.com" }, projectSettings: settings,
      context: { organisationId: "org1", projectId: "proj1", apiKeyId: null, settings },
    })
    expect(res.status).toBe(200)
    const body = await jsonFromResponse(res)
    expect(body.ui).toMatchObject({ inputType: "singleSelect", options: ["A gig", "A track", "Someone brought me along", "I've only just found you"] })
  })

  it("creates session with configured application opener", async () => {
    const { startGatekeeperSession } = await import("@/lib/start-gatekeeper-session")
    const res = await startGatekeeperSession({
      sessionId: "gk_start_sess_12345678",
      applicantIdentity: { email: "applicant@example.com" },
      context: {
        organisationId: "org1",
        projectId: "proj1",
        apiKeyId: null,
        settings: projectSettings,
      },
      projectSettings,
    })
    expect(res.status).toBe(200)
    const body = await jsonFromResponse(res as Response)
    expect(body.bootstrapped).toBe(true)
    expect(body.resumed).toBe(false)
    expect(body.projectType).toBe("gatekeeper")
    expect(body.message).toBe(customOpening)
    expect((body.ui as { inputType: string }).inputType).toBe("text")

    const supa = await import("@/lib/supabase")
    const s = (
      supa as unknown as {
        __state: { sessions: FakeRow[]; messages: FakeRow[] }
      }
    ).__state
    expect(s.sessions[0]?.applicant_email).toBe("applicant@example.com")
    expect(s.messages).toHaveLength(1)
    expect(s.messages[0]?.role).toBe("assistant")
    expect(s.messages[0]?.content).toBe(customOpening)
  })

  it("tags the opener with the first configured application signal", async () => {
    const settingsWithSignals = {
      ...projectSettings,
      applicationExperience: {
        ...projectSettings.applicationExperience,
        required_signals: ["Why they came", "Community contribution"],
      },
    }
    const { startGatekeeperSession } = await import("@/lib/start-gatekeeper-session")
    const res = await startGatekeeperSession({
      sessionId: "gk_signal_state_12345678",
      applicantIdentity: { email: "applicant@example.com" },
      context: {
        organisationId: "org1",
        projectId: "proj1",
        apiKeyId: null,
        settings: settingsWithSignals,
      },
      projectSettings: settingsWithSignals,
    })
    expect(res.status).toBe(200)

    const supa = await import("@/lib/supabase")
    const state = (supa as unknown as { __state: { messages: FakeRow[] } })
      .__state
    expect(
      (state.messages[0]?.metadata as Record<string, unknown>)
        .application_next_signal,
    ).toEqual({ key: "why_they_came", label: "Why they came" })
  })

  it("uses the fixed open-text COLORS question as the first inflection point", async () => {
    const colorsSettings = {
      ...projectSettings,
      applicationExperience: {
        opening_message: "Welcome. Choose what brought you here.",
        opening_interaction: {
          inputType: "singleSelect" as const,
          options: ["Discover", "Community", "Share Work"],
        },
        required_signals: [
          "What brought you here?",
          "Name an artist more people should know about.",
          "What's the last song you recommended?",
          "Someone shares unfinished music that isn't really for you. How would you respond?",
          "Which sounds most like you?",
          "What's one thing you could realistically contribute in your first month?",
        ],
      },
    }
    const { startGatekeeperSession } = await import("@/lib/start-gatekeeper-session")
    const res = await startGatekeeperSession({
      sessionId: "gk_colors_opening_12345678",
      applicantIdentity: { email: "applicant@example.com" },
      context: {
        organisationId: "org1",
        projectId: "proj1",
        apiKeyId: null,
        settings: colorsSettings,
      },
      projectSettings: colorsSettings,
    })
    const body = await jsonFromResponse(res as Response)

    expect(body.message).toBe(
      "Why do you want to be an early applicant for the Forum?",
    )
    expect(body.ui).toMatchObject({ inputType: "text" })
    expect(body.ui).not.toHaveProperty("options")
    const supa = await import("@/lib/supabase")
    const state = (supa as unknown as { __state: { messages: FakeRow[] } }).__state
    expect(state.messages[0]?.metadata).toMatchObject({
      application_rubric_version: "colors_forum_v1",
      application_next_signal: { key: "forum_hopes", label: "Forum hopes" },
    })
  })

  it("starts projects configured for the newer COLORS engine on that engine", async () => {
    const { startGatekeeperSession } = await import("@/lib/start-gatekeeper-session")
    const colorsSettings = { ...projectSettings, raw: { ...projectSettings.raw, conversation_engine: "colors_forum" } }
    const res = await startGatekeeperSession({
      sessionId: "gk_start_colors_12345678",
      applicantIdentity: { email: "applicant@example.com" },
      context: { organisationId: "org1", projectId: "proj1", apiKeyId: null, settings: colorsSettings },
      projectSettings: colorsSettings,
    })
    expect(res.status).toBe(200)
    const supa = await import("@/lib/supabase")
    const s = (supa as unknown as { __state: { messages: FakeRow[] } }).__state
    expect(s.messages[0]?.metadata).toMatchObject({ conversation_engine: "colors_thin_pilot_v1" })
  })

  it("leaves other projects on the standard engine", async () => {
    const { startGatekeeperSession } = await import("@/lib/start-gatekeeper-session")
    await startGatekeeperSession({
      sessionId: "gk_start_standard_12345678",
      applicantIdentity: { email: "applicant@example.com" },
      context: { organisationId: "org1", projectId: "proj1", apiKeyId: null, settings: projectSettings },
      projectSettings,
    })
    const supa = await import("@/lib/supabase")
    const s = (supa as unknown as { __state: { messages: FakeRow[] } }).__state
    expect((s.messages[0]?.metadata as Record<string, unknown>).conversation_engine).toBeUndefined()
  })

  it("uses client openingMessage over project default for new sessions", async () => {
    const { startGatekeeperSession } = await import("@/lib/start-gatekeeper-session")
    const res = await startGatekeeperSession({
      sessionId: "gk_client_opening_12345678",
      openingMessage: "You're applying to COLORS.",
      allowMissingApplicantIdentity: true,
      context: {
        organisationId: "org1",
        projectId: "proj1",
        apiKeyId: null,
        settings: projectSettings,
      },
      projectSettings,
    })
    const body = await jsonFromResponse(res as Response)
    expect(body.message).toBe("You're applying to COLORS.")

    const supa = await import("@/lib/supabase")
    const s = (supa as unknown as { __state: { messages: FakeRow[] } }).__state
    expect(s.messages[0]?.content).toBe("You're applying to COLORS.")
  })

  it("uses client openingInteraction for the bootstrap ui", async () => {
    const { startGatekeeperSession } = await import("@/lib/start-gatekeeper-session")
    const res = await startGatekeeperSession({
      sessionId: "gk_opening_interaction_12345678",
      openingInteraction: {
        intent: "probe",
        inputType: "singleSelect",
        emotionalState: "neutral",
        visualState: "curious",
        options: ["Artist", "Curator"],
      },
      allowMissingApplicantIdentity: true,
      context: {
        organisationId: "org1",
        projectId: "proj1",
        apiKeyId: null,
        settings: projectSettings,
      },
      projectSettings,
    })
    const body = await jsonFromResponse(res as Response)
    expect(body.ui).toEqual({
      intent: "probe",
      inputType: "singleSelect",
      emotionalState: "neutral",
      visualState: "curious",
      options: ["Artist", "Curator"],
    })

    const supa = await import("@/lib/supabase")
    const s = (supa as unknown as { __state: { messages: FakeRow[] } }).__state
    expect((s.messages[0]?.metadata as { ui: unknown }).ui).toEqual(body.ui)
  })

  it("is idempotent for existing active session", async () => {
    const supa = await import("@/lib/supabase")
    const s = (
      supa as unknown as { __state: { sessions: FakeRow[]; messages: FakeRow[] } }
    ).__state
    s.sessions.push({
      id: "s1",
      session_id: "gk_start_sess_12345678",
      project_id: "proj1",
      status: "active",
    })
    s.messages.push({
      id: "m1",
      session_id: "s1",
      role: "assistant",
      content: "Existing opener",
      metadata: {
        ui: {
          intent: "probe",
          inputType: "singleSelect",
          emotionalState: "neutral",
          visualState: "curious",
          options: ["Discover", "Community", "Share Work"],
        },
      },
    })
    s.messages.push({
      id: "m2",
      session_id: "s1",
      role: "user",
      content: "A response that has not received an assistant turn yet",
    })

    const { startGatekeeperSession } = await import("@/lib/start-gatekeeper-session")
    const res = await startGatekeeperSession({
      sessionId: "gk_start_sess_12345678",
      context: {
        organisationId: "org1",
        projectId: "proj1",
        apiKeyId: null,
        settings: projectSettings,
      },
      projectSettings,
    })
    const body = await jsonFromResponse(res as Response)
    expect(body.message).toBe("Existing opener")
    expect(body.resumed).toBe(true)
    expect(body.ui).toEqual({
      intent: "probe",
      inputType: "singleSelect",
      emotionalState: "neutral",
      visualState: "curious",
      options: ["Discover", "Community", "Share Work"],
    })
    expect(s.messages).toHaveLength(2)
  })

  it("rejects concluded session", async () => {
    const supa = await import("@/lib/supabase")
    const s = (
      supa as unknown as { __state: { sessions: FakeRow[] } }
    ).__state
    s.sessions.push({
      id: "s1",
      session_id: "gk_concluded_sess_12345678",
      project_id: "proj1",
      status: "passed",
    })

    const { startGatekeeperSession } = await import("@/lib/start-gatekeeper-session")
    const res = await startGatekeeperSession({
      sessionId: "gk_concluded_sess_12345678",
      context: {
        organisationId: "org1",
        projectId: "proj1",
        apiKeyId: null,
        settings: projectSettings,
      },
      projectSettings,
    })
    expect(res.status).toBe(409)
    const body = await jsonFromResponse(res as Response)
    expect(body.error).toBe("Session concluded")
  })

  it("uses project openingInteraction when client override is absent", async () => {
    const configuredProjectSettings = {
      projectType: "gatekeeper" as const,
      applicationExperience: {
        opening_message: customOpening,
        opening_interaction: {
          inputType: "singleSelect" as const,
          options: ["Artist", "Curator"],
        },
      },
      flowConfig: null,
      onboardingExperience: { ...DEFAULT_ONBOARDING_EXPERIENCE },
      raw: {},
    }

    const { startGatekeeperSession } = await import("@/lib/start-gatekeeper-session")
    const res = await startGatekeeperSession({
      sessionId: "gk_project_opening_interaction_12345678",
      allowMissingApplicantIdentity: true,
      context: {
        organisationId: "org1",
        projectId: "proj1",
        apiKeyId: null,
        settings: configuredProjectSettings,
      },
      projectSettings: configuredProjectSettings,
    })
    const body = await jsonFromResponse(res as Response)
    expect(body.ui).toEqual({
      intent: "probe",
      inputType: "singleSelect",
      emotionalState: "neutral",
      visualState: "curious",
      options: ["Artist", "Curator"],
    })
  })

  it("requires applicant email for public API starts", async () => {
    const { startGatekeeperSession } = await import("@/lib/start-gatekeeper-session")
    const res = await startGatekeeperSession({
      sessionId: "gk_missing_applicant_12345678",
      context: {
        organisationId: "org1",
        projectId: "proj1",
        apiKeyId: "key1",
        settings: {
          ...projectSettings,
          applicationExperience: {
            opening_message: DEFAULT_APPLICATION_OPENING_MESSAGE,
          },
        },
      },
      projectSettings: {
        ...projectSettings,
        applicationExperience: {
          opening_message: DEFAULT_APPLICATION_OPENING_MESSAGE,
        },
      },
    })
    expect(res.status).toBe(400)
    const body = await jsonFromResponse(res as Response)
    expect(body.error).toBe("applicant.email is required to start a session")
  })
  it("stores the same details for a community application while keeping its normal opening", async () => {
    const { startGatekeeperSession } = await import("@/lib/start-gatekeeper-session")
    const applicant = { email: "member@example.com", name: "Example Member", details: { city: "Example City", age: 24, socialLinks: [], musicLinks: [] } }
    const context = { organisationId: "org1", projectId: "proj1", apiKeyId: "key1", settings: projectSettings }
    const response = await startGatekeeperSession({ sessionId: "community-session-1", applicantIdentity: applicant, context, projectSettings, openingMessage: "What brings you to the community?" })
    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({ message: "What brings you to the community?" })
    const supa = await import("@/lib/supabase") as unknown as { __state: { sessions: FakeRow[] } }
    expect(supa.__state.sessions[0]).toMatchObject({ application_audience: "community", applicant_details: applicant.details })
  })

  it("persists artist facts and starts an artist conversation without demanding links", async () => {
    const { startGatekeeperSession } = await import("@/lib/start-gatekeeper-session")
    const { ARTIST_APPLICATION_OPENING } = await import("@/lib/artist-application")
    const applicant = { email: "artist@example.com", name: "Example Artist", artist: { city: "Example City", age: 24, socialLinks: [], musicLinks: [] } }
    const context = { organisationId: "org1", projectId: "proj1", apiKeyId: "key1", settings: projectSettings }
    const response = await startGatekeeperSession({ sessionId: "artist-session-1", applicantIdentity: applicant, context, projectSettings, openingInteraction: { intent: "probe", emotionalState: "neutral", visualState: "curious", inputType: "singleSelect", options: ["Listen", "Discuss"] } })
    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({ message: ARTIST_APPLICATION_OPENING, ui: { inputType: "text" } })
    const supa = await import("@/lib/supabase") as unknown as { __state: { sessions: FakeRow[] } }
    expect(supa.__state.sessions[0]).toMatchObject({ applicant_name: applicant.name, applicant_details: applicant.artist })
    const resumed = await startGatekeeperSession({ sessionId: "artist-session-1", applicantIdentity: { email: applicant.email }, context, projectSettings })
    expect(await resumed.json()).toMatchObject({ resumed: true, message: ARTIST_APPLICATION_OPENING })
    expect(supa.__state.sessions).toHaveLength(1)
    expect(supa.__state.sessions[0].applicant_details).toEqual(applicant.artist)
  })

})
