import { readProjectConversation } from "@/lib/project-conversation-config"
import { projectConversationConfiguration } from "@/lib/project-conversation-runtime"
import { COLORS_THIN_PILOT_MARKER, projectUsesColorsEngine } from "@/lib/colors-engine"
import { legacyEngineEnabled, retiredEngineBody, usesRetiredEngine } from "@/lib/retired-engine"
import { CONVERSATION_ENGINE_MARKER, demoConversationProfile, usesReusableConversationEngine } from "@/lib/demo-conversation-profiles"
import { ARTIST_APPLICATION_OPENING } from "@/lib/artist-application"
import { NextResponse } from "next/server"
import {
  applicantIdentityPayload,
  type ApplicantIdentity,
} from "@/lib/applicant-identity"
import { log } from "@/lib/logger"
import { REQUEST_ID_HEADER } from "@/lib/request-trace"
import { supabase } from "@/lib/supabase"
import { ERASED_SESSION_CODE, ERASED_SESSION_MESSAGE } from "@/lib/session-privacy"
import { resolveActivePersonaId } from "@/lib/persona-resolution"
import type { ProjectContext } from "@/lib/project-resolution"
import { touchApiKeyLastUsed } from "@/lib/project-resolution"
import { DEFAULT_APPLICATION_OPENING_MESSAGE, type NormalizedProjectSettings } from "@/lib/project-settings"
import {
  resolveGatekeeperOpeningInteraction,
  resolveGatekeeperOpeningMessage,
} from "@/lib/opening-message"
import {
  DEFAULT_INTERACTION_SPEC,
  type GrouchoInteractionSpec,
} from "@/lib/gatekeeper-interaction-spec"
import type { PostSessionMessageInput } from "@/lib/post-session-message"
import { isConcludedSessionStatus } from "@/lib/session-status"
import { invitationAllowsStart, resolveApplicationInvitation } from "@/lib/application-invitations"
import {
  applicationOpeningMessageForSignals,
  applicationSignalDefinitions,
  colorsForumV1SignalDefinitions,
  COLORS_FORUM_V1_RUBRIC,
  applicationSignalMetadata,
  isColorsForumSignalSet,
} from "@/lib/application-signal-state"

function traceJson(
  input: Pick<PostSessionMessageInput, "requestId">,
  body: unknown,
  init?: ResponseInit,
): NextResponse {
  const headers = new Headers(init?.headers)
  if (input.requestId) headers.set(REQUEST_ID_HEADER, input.requestId)
  return NextResponse.json(body, { ...init, headers })
}

export type StartGatekeeperSessionInput = {
  sessionId: string
  personaId?: string
  applicantIdentity?: ApplicantIdentity | null
  openingMessage?: string
  openingInteraction?: GrouchoInteractionSpec
  allowMissingApplicantIdentity?: boolean
  requestId?: string
  context: ProjectContext
  projectSettings: NormalizedProjectSettings
  conversationEngine?: string
  /** Recorded on the opening message so API turns on demo sessions never run completion. */
  demoSession?: boolean
  /** The demo chooses a walkthrough without collecting a full applicant profile. */
  demoAudience?: "artist" | "community"
  /** Server-authorised preview snapshot, kept out of application reporting. */
  personaPreview?: { actor: string; id: string; name: string; version: number; prompt: string }
  sharedDemoPreview?: boolean
  invitationToken?: string
}

async function resolvePersonaId(
  input: StartGatekeeperSessionInput,
): Promise<string | null> {
  const settingsPersonaId =
    typeof input.projectSettings.raw.persona_id === "string"
      ? input.projectSettings.raw.persona_id
      : null
  // A caller-supplied persona only counts if this organisation may use it; then the project's, then the default.
  const custom = readProjectConversation(input.projectSettings.raw)
  if (custom && !(custom.version === 2 && custom.applicationReview)) return null
  return resolveActivePersonaId(
    [input.personaId, settingsPersonaId],
    input.context.organisationId,
  )
}

export async function startGatekeeperSession(
  input: StartGatekeeperSessionInput,
): Promise<NextResponse> {
  const {
    sessionId,
    context,
    projectSettings,
    applicantIdentity,
    allowMissingApplicantIdentity,
  } = input
  if (projectSettings.projectType === "ticket_access") {
    return traceJson(input, { error: "Ticket access is simulation-only. Open the admin ticket workspace." }, { status: 409 })
  }
  if (!input.conversationEngine && usesRetiredEngine(projectSettings.raw) && !legacyEngineEnabled()) {
    return traceJson(input, retiredEngineBody, { status: 410 })
  }
  const { organisationId, projectId, apiKeyId } = context
  // The existing preview marker keeps these runs out of the application queue and public session access.
  const isolatedPreview = input.personaPreview ?? (input.sharedDemoPreview ? { source: "project_demo" } : null)
  if (projectSettings.raw.application_invitation_required === true) {
    try {
      const invitation = await resolveApplicationInvitation(projectId, input.invitationToken)
      if (!invitationAllowsStart(invitation, sessionId, applicantIdentity)) {
        return traceJson(input, { error: "A valid invitation for this applicant and application is required." }, { status: 403 })
      }
    } catch {
      return traceJson(input, { error: "Invitation service unavailable. Please retry." }, { status: 503 })
    }
  }
  // Projects configured for the newer COLORS engine start every new session on it.
  const demoProfile = demoConversationProfile(projectSettings.raw)
  const projectConversation = readProjectConversation(projectSettings.raw)
  if (usesReusableConversationEngine(projectSettings.raw) && !demoProfile) {
    return traceJson(input, { error: "Demo conversation profile is not configured" }, { status: 503 })
  }
  const conversationEngine = projectConversation ? projectConversationConfiguration(projectConversation).marker : demoProfile ? CONVERSATION_ENGINE_MARKER : input.conversationEngine ??
    (projectUsesColorsEngine(projectSettings.raw) ? COLORS_THIN_PILOT_MARKER : undefined)
  const configuredSignals = applicationSignalDefinitions(
    projectSettings.applicationExperience.required_signals,
  )
  const colorsForumV1 = isColorsForumSignalSet(configuredSignals)
  const openingSignals = colorsForumV1
    ? colorsForumV1SignalDefinitions()
    : configuredSignals
  const configuredOpeningMessage = resolveGatekeeperOpeningMessage(
    input.openingMessage,
    projectSettings.applicationExperience.opening_message,
  )
  const artistWalkthrough = input.demoAudience ? input.demoAudience === "artist" : Boolean(applicantIdentity?.artist)
  const openingMessage = (input.demoAudience === "artist" && !projectConversation)
    ? ARTIST_APPLICATION_OPENING
    : demoProfile?.opening ?? (artistWalkthrough
      ? ARTIST_APPLICATION_OPENING
      : input.demoAudience && configuredOpeningMessage !== DEFAULT_APPLICATION_OPENING_MESSAGE
        ? configuredOpeningMessage
        : applicationOpeningMessageForSignals(configuredOpeningMessage, openingSignals))
  const configuredOpeningInteraction = resolveGatekeeperOpeningInteraction(
    input.openingInteraction,
    projectSettings.applicationExperience.opening_interaction,
  )
  const demoOpeningChoice = demoProfile?.openingChoice ? demoProfile.choices[demoProfile.openingChoice] : undefined
  const openingInteraction = demoProfile
    ? { ...DEFAULT_INTERACTION_SPEC, ...(demoOpeningChoice ? { inputType: demoOpeningChoice.inputType ?? "singleSelect" as const, options: [...demoOpeningChoice.options] } : {}) }
    : artistWalkthrough
    ? { ...DEFAULT_INTERACTION_SPEC, inputType: "text" as const }
    : isColorsForumSignalSet(openingSignals) &&
    configuredOpeningInteraction.inputType !== "mediaChoice"
    ? {
        ...DEFAULT_INTERACTION_SPEC,
        inputType: "text" as const,
        visualState: "curious" as const,
      }
    : configuredOpeningInteraction
  const openingSignal = openingSignals[0] ?? null

  if (apiKeyId) touchApiKeyLastUsed(apiKeyId)

  const resolvedPersonaId = await resolvePersonaId(input)

  const { data: existing } = await supabase
    .from("sessions")
    .select("id, status, applicant_email, applicant_name, applicant_details, application_audience, profile")
    .eq("session_id", sessionId)
    .eq("project_id", projectId)
    .maybeSingle()

  if (existing) {
    if (existing.profile?.persona_preview && !isolatedPreview) {
      return traceJson(input, { error: "Continue this preview from the dashboard." }, { status: 403 })
    }
    if (isConcludedSessionStatus(existing.status)) {
      return traceJson(input, { error: "Session concluded" }, { status: 409 })
    }
    if (
      applicantIdentity?.email &&
      existing.applicant_email &&
      existing.applicant_email !== applicantIdentity.email
    ) {
      return traceJson(
        input,
        { error: "Applicant identity does not match this session" },
        { status: 409 },
      )
    }
    if (applicantIdentity && !existing.applicant_email) {
      await supabase
        .from("sessions")
        .update(applicantIdentityPayload(applicantIdentity))
        .eq("id", existing.id)
    }

    const { data: lastMsg } = await supabase
      .from("messages")
      .select("role, content, metadata")
      .eq("session_id", existing.id)
      .eq("role", "assistant")
      .order("sent_at", { ascending: false })
      .limit(1)
      .maybeSingle()

    const lastAssistant =
      lastMsg?.role === "assistant" ? lastMsg.content : openingMessage
    const lastUi =
      lastMsg?.metadata &&
      typeof lastMsg.metadata === "object" &&
      "ui" in lastMsg.metadata
        ? (lastMsg.metadata.ui as GrouchoInteractionSpec)
        : openingInteraction

    return traceJson(input, {
      message: lastAssistant,
      status: "active",
      projectType: "gatekeeper",
      ui: lastUi,
      bootstrapped: true,
      resumed: true,
    })
  }

  if (!applicantIdentity && !allowMissingApplicantIdentity) {
    return traceJson(
      input,
      { error: "applicant.email is required to start a session" },
      { status: 400 },
    )
  }

  const { data: created, error: createError } = await supabase
    .from("sessions")
    .insert({
      session_id: sessionId,
      persona_id: resolvedPersonaId,
      organisation_id: organisationId,
      project_id: projectId,
      ...applicantIdentityPayload(applicantIdentity),
      ...(input.demoAudience ? { application_audience: input.demoAudience } : {}),
      ...(isolatedPreview ? { profile: { persona_preview: isolatedPreview } } : {}),
    })
    .select("id")
    .single()

  if (createError?.code === ERASED_SESSION_CODE) {
    return traceJson(input, { error: ERASED_SESSION_MESSAGE }, { status: 410 })
  }
  if (createError?.code === "23505") {
    const { data: raced } = await supabase
      .from("sessions")
      .select("id, status, applicant_email, applicant_name, applicant_details, application_audience, profile")
      .eq("session_id", sessionId)
      .eq("project_id", projectId)
      .maybeSingle()
    if (raced?.profile?.persona_preview && !isolatedPreview) {
      return traceJson(input, { error: "Continue this preview from the dashboard." }, { status: 403 })
    }
    if (raced && !isConcludedSessionStatus(raced.status)) {
      const { data: lastMsg } = await supabase
        .from("messages")
        .select("role, content, metadata")
        .eq("session_id", raced.id)
        .eq("role", "assistant")
        .order("sent_at", { ascending: false })
        .limit(1)
        .maybeSingle()
      const lastAssistant =
        lastMsg?.role === "assistant" ? lastMsg.content : openingMessage
      const lastUi =
        lastMsg?.metadata &&
        typeof lastMsg.metadata === "object" &&
        "ui" in lastMsg.metadata
          ? (lastMsg.metadata.ui as GrouchoInteractionSpec)
          : openingInteraction
      return traceJson(input, {
        message: lastAssistant,
        status: "active",
        projectType: "gatekeeper",
        ui: lastUi,
        bootstrapped: true,
        resumed: true,
      })
    }
  }

  if (createError || !created) {
    log.error("gatekeeper_start_session_create_failed", {
      requestId: input.requestId,
      projectId,
      detail: createError?.message,
      code: createError?.code,
    })
    return traceJson(
      input,
      {
        error: "Database error",
        detail:
          process.env.NODE_ENV === "development"
            ? createError?.message
            : undefined,
      },
      { status: 500 },
    )
  }

  await supabase.from("messages").insert({
    session_id: created.id,
    organisation_id: organisationId,
    project_id: projectId,
    role: "assistant",
    content: openingMessage,
    metadata: {
      gatekeeper_bootstrap: true,
      ...(conversationEngine ? { conversation_engine: conversationEngine } : {}),
      ...(demoProfile ? { conversation_profile: demoProfile.id, ...(!readProjectConversation(projectSettings.raw) ? { demo_simulation: true } : {}), ...(demoProfile.openingChoice ? { conversation_choice_key: demoProfile.openingChoice } : {}) } : {}),
      ...(projectConversation?.version === 2 && projectConversation.applicationReview ? { project_conversation: projectConversation } : {}),
      ...(input.demoSession ? { colors_demo_session: true } : {}),
      ...(isolatedPreview ? { persona_preview: true } : {}),
      ...(colorsForumV1 ? { application_rubric_version: COLORS_FORUM_V1_RUBRIC } : {}),
      ui: openingInteraction,
      ...(openingSignal
        ? { application_next_signal: applicationSignalMetadata(openingSignal) }
        : {}),
    },
  })

  return traceJson(input, {
    message: openingMessage,
    status: "active",
    projectType: "gatekeeper",
    ui: openingInteraction,
    bootstrapped: true,
    resumed: false,
    ...(demoProfile ? { engine: CONVERSATION_ENGINE_MARKER, profile: demoProfile.id, details: {} } : {}),
  })
}
