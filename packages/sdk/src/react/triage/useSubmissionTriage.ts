"use client"

import { useCallback, useContext, useEffect, useMemo, useState } from "react"
import { createClient, type GrouchoClient } from "../../client.js"
import { GrouchoContext } from "../context.js"
import {
  applyTriageToSubmissions,
  computeTriageStatuses,
  filterActiveTriageFindings,
  prepareSubmissionsForTriage,
  type AppliedTriageQueue,
  type SubmissionTriageResult,
  type TriageAction,
  type TriageFinding,
  type TriageFlag,
  type TriageSubmissionStatus,
} from "../../triage.js"

export type UseSubmissionTriageOptions<T extends Record<string, unknown>> = {
  submissions: readonly T[]
  /** Pre-configured Groucho client. Overrides `baseUrl` and `GrouchoProvider`. */
  client?: GrouchoClient
  /** Host triage relay base URL, e.g. `/api/groucho/triage`. */
  baseUrl?: string
  /** Optional ID accessor matching your submission rows. */
  getId?: (row: T, index: number) => string
  /** Dot-path ID field if your rows use something other than `id`/`externalId`. */
  idField?: string | null
  /** Fetch the latest saved triage run and actions on mount (default: `true`). */
  autoLoad?: boolean
  /** Client-side one-way hashing of PII fields like `email` before calling `/analyze` (default: `true`). */
  sanitize?: boolean
  /** Fields to hash when `sanitize` is enabled (defaults to email/phone fields). */
  hashFields?: readonly string[]
  /** Fields to strip completely before sending to Groucho. */
  omitFields?: readonly string[]
  /** Optional project/org salt mixed into hashed PII tokens. */
  hashSalt?: string
  /** Auto-discover schema if none exists yet (default: `true`). */
  autoDiscover?: boolean
  /** Optional project context sent on auto-discovery. */
  projectContext?: string
}

export type UseSubmissionTriageReturn<T extends Record<string, unknown>> = {
  result: SubmissionTriageResult | null
  actions: TriageAction[]
  submissionStatuses: Record<string, TriageSubmissionStatus>
  submissionLabels: Record<string, string>
  activeFindings: {
    collisions: TriageFinding[]
    groups: TriageFinding[]
    possibleSpam: TriageFinding[]
  }
  queue: AppliedTriageQueue<T>
  loading: boolean
  busy: string | null
  error: string | null
  refresh: () => Promise<void>
  runAnalyze: (overrideSubmissions?: readonly T[]) => Promise<SubmissionTriageResult | null>
  squash: (input: {
    finding?: TriageFinding
    primarySubmissionId: string
    targetSubmissionIds: string[]
    flag?: TriageFlag | null
    note?: string | null
    actorId?: string
  }) => Promise<TriageAction | null>
  flag: (input: {
    finding?: TriageFinding
    targetSubmissionIds: string[]
    flag: TriageFlag
    note?: string | null
    actorId?: string
  }) => Promise<TriageAction | null>
  addNote: (input: {
    finding?: TriageFinding
    targetSubmissionIds: string[]
    note: string
    actorId?: string
  }) => Promise<TriageAction | null>
  undoAction: (actionId: string) => Promise<void>
  dismiss: (finding: TriageFinding, reason?: string) => Promise<void>
}

export function useSubmissionTriage<T extends Record<string, unknown>>(
  options: UseSubmissionTriageOptions<T>,
): UseSubmissionTriageReturn<T> {
  const contextClient = useContext(GrouchoContext)
  const resolvedClient = useMemo(() => {
    if (options.client) return options.client
    if (options.baseUrl) return createClient({ baseUrl: options.baseUrl })
    return contextClient
  }, [options.client, options.baseUrl, contextClient])

  const [result, setResult] = useState<SubmissionTriageResult | null>(null)
  const [actions, setActions] = useState<TriageAction[]>([])
  const [serverStatuses, setServerStatuses] = useState<Record<string, TriageSubmissionStatus> | null>(
    null,
  )
  const [dismissedFingerprints, setDismissedFingerprints] = useState<Set<string>>(() => new Set())
  const [loading, setLoading] = useState(Boolean(options.autoLoad ?? true))
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const refresh = useCallback(async () => {
    if (!resolvedClient) {
      setLoading(false)
      return
    }
    setLoading(true)
    setError(null)
    try {
      const payload = await resolvedClient.triage.getRuns({ limit: 1 })
      setActions(payload.actions ?? [])
      setServerStatuses(payload.submissionStatuses ?? null)
      if (payload.latest?.result) {
        setResult(payload.latest.result)
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load submission triage state.")
    } finally {
      setLoading(false)
    }
  }, [resolvedClient])

  useEffect(() => {
    if (options.autoLoad === false) {
      setLoading(false)
      return
    }
    void refresh()
  }, [options.autoLoad, refresh])

  const runAnalyze = useCallback(
    async (overrideSubmissions?: readonly T[]) => {
      if (!resolvedClient) {
        setError("Missing Groucho client or baseUrl.")
        return null
      }
      const source = overrideSubmissions ?? options.submissions
      if (source.length === 0) return null
      setBusy("analyze")
      setError(null)
      try {
        const payloadRows =
          options.sanitize === false
            ? [...source]
            : await prepareSubmissionsForTriage(source, {
                hashFields: options.hashFields,
                omitFields: options.omitFields,
                salt: options.hashSalt,
              })
        const nextResult = await resolvedClient.triage.analyze({
          submissions: payloadRows,
          autoDiscover: options.autoDiscover ?? true,
          ...(options.projectContext !== undefined
            ? { projectContext: options.projectContext }
            : {}),
        })
        setResult(nextResult)
        if (nextResult.appliedActions) setActions(nextResult.appliedActions)
        if (nextResult.submissionStatuses) setServerStatuses(nextResult.submissionStatuses)
        setDismissedFingerprints(new Set())
        return nextResult
      } catch (err) {
        setError(err instanceof Error ? err.message : "Could not analyze submissions.")
        return null
      } finally {
        setBusy(null)
      }
    },
    [
      resolvedClient,
      options.submissions,
      options.sanitize,
      options.hashFields,
      options.omitFields,
      options.hashSalt,
      options.autoDiscover,
      options.projectContext,
    ],
  )

  const createActionMutation = useCallback(
    async (
      busyKey: string,
      payload: Parameters<GrouchoClient["triage"]["createAction"]>[0],
    ): Promise<TriageAction | null> => {
      if (!resolvedClient) {
        setError("Missing Groucho client or baseUrl.")
        return null
      }
      setBusy(busyKey)
      setError(null)
      try {
        const res = await resolvedClient.triage.createAction(payload)
        setActions((prev) => [res.action, ...prev])
        setServerStatuses(res.submissionStatuses)
        return res.action
      } catch (err) {
        setError(err instanceof Error ? err.message : "Could not record triage action.")
        return null
      } finally {
        setBusy(null)
      }
    },
    [resolvedClient],
  )

  const squash = useCallback(
    async (input: {
      finding?: TriageFinding
      primarySubmissionId: string
      targetSubmissionIds: string[]
      flag?: TriageFlag | null
      note?: string | null
      actorId?: string
    }) =>
      createActionMutation(`squash:${input.finding?.fingerprint ?? input.primarySubmissionId}`, {
        actionType: "squash",
        fingerprint: input.finding?.fingerprint,
        findingCategory: input.finding?.category,
        primarySubmissionId: input.primarySubmissionId,
        targetSubmissionIds: input.targetSubmissionIds,
        flag: input.flag ?? null,
        note: input.note ?? null,
        actorId: input.actorId,
      }),
    [createActionMutation],
  )

  const flag = useCallback(
    async (input: {
      finding?: TriageFinding
      targetSubmissionIds: string[]
      flag: TriageFlag
      note?: string | null
      actorId?: string
    }) =>
      createActionMutation(`flag:${input.finding?.fingerprint ?? input.targetSubmissionIds[0] ?? "batch"}`, {
        actionType: "flag",
        fingerprint: input.finding?.fingerprint,
        findingCategory: input.finding?.category,
        targetSubmissionIds: input.targetSubmissionIds,
        flag: input.flag,
        note: input.note ?? null,
        actorId: input.actorId,
      }),
    [createActionMutation],
  )

  const addNote = useCallback(
    async (input: {
      finding?: TriageFinding
      targetSubmissionIds: string[]
      note: string
      actorId?: string
    }) =>
      createActionMutation(`note:${input.finding?.fingerprint ?? input.targetSubmissionIds[0] ?? "batch"}`, {
        actionType: "note",
        fingerprint: input.finding?.fingerprint,
        findingCategory: input.finding?.category,
        targetSubmissionIds: input.targetSubmissionIds,
        note: input.note,
        actorId: input.actorId,
      }),
    [createActionMutation],
  )

  const undoAction = useCallback(
    async (actionId: string) => {
      if (!resolvedClient) return
      setBusy(`undo:${actionId}`)
      setError(null)
      try {
        await resolvedClient.triage.deleteAction(actionId)
        setActions((prev) => {
          const next = prev.filter((a) => a.id !== actionId)
          setServerStatuses(computeTriageStatuses(next))
          return next
        })
      } catch (err) {
        setError(err instanceof Error ? err.message : "Could not undo action.")
      } finally {
        setBusy(null)
      }
    },
    [resolvedClient],
  )

  const dismiss = useCallback(
    async (finding: TriageFinding, reason?: string) => {
      if (!resolvedClient) return
      setBusy(`dismiss:${finding.fingerprint}`)
      setError(null)
      try {
        await resolvedClient.triage.createDismissal({
          fingerprint: finding.fingerprint,
          category: finding.category,
          submissionIds: finding.submissionIds,
          ...(reason ? { reason } : {}),
        })
        setDismissedFingerprints((prev) => new Set(prev).add(finding.fingerprint))
      } catch (err) {
        setError(err instanceof Error ? err.message : "Could not dismiss finding.")
      } finally {
        setBusy(null)
      }
    },
    [resolvedClient],
  )

  const submissionStatuses = useMemo(
    () => serverStatuses ?? computeTriageStatuses(actions),
    [serverStatuses, actions],
  )

  const queue = useMemo(
    () =>
      applyTriageToSubmissions(
        options.submissions,
        { statuses: submissionStatuses },
        { getId: options.getId, idField: options.idField },
      ),
    [options.submissions, submissionStatuses, options.getId, options.idField],
  )

  const activeFindings = useMemo(
    () => filterActiveTriageFindings(result, actions, dismissedFingerprints),
    [result, actions, dismissedFingerprints],
  )

  const submissionLabels = useMemo(() => {
    const map: Record<string, string> = { ...(result?.submissionLabels ?? {}) }
    if (result) {
      for (const f of [...result.collisions, ...result.groups, ...result.possibleSpam]) {
        for (const sub of f.submissions ?? []) {
          if (sub.label && !map[sub.id]) map[sub.id] = sub.label
        }
      }
    }
    return map
  }, [result])

  return {
    result,
    actions,
    submissionStatuses,
    submissionLabels,
    activeFindings,
    queue,
    loading,
    busy,
    error,
    refresh,
    runAnalyze,
    squash,
    flag,
    addNote,
    undoAction,
    dismiss,
  }
}
