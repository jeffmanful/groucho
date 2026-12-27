import { createClient, type GrouchoClient, type GrouchoClientOptions } from "./client.js"

export type CreateServerClientOptions = Omit<GrouchoClientOptions, "apiKey"> & {
  /** Required on the server — never pass to browser bundles. */
  apiKey: string
}

/**
 * Same as {@link createClient} but requires `apiKey` (typed for server-only usage).
 */
export function createServerClient(options: CreateServerClientOptions): GrouchoClient {
  return createClient(options)
}

export { createClient } from "./client.js"
export type { GrouchoClient, GrouchoClientOptions } from "./client.js"
export { GrouchoApiError } from "./errors.js"
export {
  createGrouchoRelay,
  createGrouchoTriageRelay,
  applicantFromRequest,
  applicantIpFrom,
  APPLICANT_PATHS,
  SUBMISSIONS_TRIAGE_PATHS,
  type GrouchoRelayOptions,
  type GrouchoTriageRelayOptions,
} from "./relay.js"
export {
  DEFAULT_TRIAGE_HASH_FIELDS,
  applyTriageToSubmissions,
  computeTriageStatuses,
  filterActiveTriageFindings,
  prepareSubmissionsForTriage,
  type AppliedTriageQueue,
  type AppliedTriageRow,
  type PrepareSubmissionsOptions,
} from "./triage.js"
export { APPLICANT_HEADERS, setApplicantHeaders, type ApplicantConnection } from "./applicant.js"
export type { ApplicantRequestOptions } from "./client.js"
export { createGrouchoApplicantRelay, type GrouchoApplicantRelayOptions } from "./applicant-relay.js"
export { createYouTubeProvider, type ArtistProvider, type ChannelEvidence } from "./artist-provider.js"
