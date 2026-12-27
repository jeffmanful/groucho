"use client"

import { ArtistIntelligence } from "./ArtistIntelligence"
import { ArtistProfilePanel } from "./ArtistProfilePanel"
import Link from "next/link"
import { useEffect, useMemo, useState, type ChangeEvent, type CSSProperties } from "react"
import { ArrowLeft } from "lucide-react"
import { projectStatus } from "./OrgOverview"
import { useOrganisationSummary } from "./OrganisationSummaryContext"
import styles from "./dashboard.module.css"
import triage from "./submission-triage.module.css"
import { parsePastedSubmissions } from "@/lib/submission-triage/parse-input"
import {
  COLORS_SAMPLE_CONTEXT,
  COLORS_SAMPLE_SUBMISSIONS,
} from "@/lib/submission-triage/sample-fixtures"
import {
  TRIAGE_FIELD_ROLES,
  TRIAGE_FLAGS,
  buildCleanedSubmissions,
  computeSubmissionStatuses,
  extractSubmissionLabel,
  extractSubmissionRecordId,
  type SubmissionTriageConfig,
  type SubmissionTriageResult,
  type TriageAction,
  type TriageDismissal,
  type TriageFieldMapping,
  type TriageFieldRole,
  type TriageFinding,
  type TriageFlag,
  type TriageRunSummary,
} from "@/lib/submission-triage/types"

const FIELD_COLUMNS = {
  "--columns": "minmax(0, 1.5fr) minmax(0, 0.7fr) minmax(0, 1.1fr) minmax(0, 1.4fr)",
} as CSSProperties

const ROLE_LABELS: Record<TriageFieldRole, string> = {
  strong_id: "Strong ID (artist/subject ID)",
  profile_url: "Profile URL (social/artist page)",
  work_url: "Work URL (track/video/portfolio)",
  work_title: "Work title",
  subject_name: "Subject / artist name",
  submitter: "Submitter / representative",
  free_text: "Free text (bio/pitch/notes)",
  status: "Lifecycle status",
  ignore: "Ignore",
}

type ResultTab = "collisions" | "groups" | "possible_spam" | "actions" | "cleaned" | "dismissed" | "raw"

const FLAG_LABELS: Record<TriageFlag, string> = {
  spam: "Spam",
  suspicious: "Suspicious",
  duplicate: "Duplicate",
  needs_review: "Needs review",
}

type CardActionMode = "squash" | "flag" | "dismiss"

type CardActionDraft = {
  mode: CardActionMode
  selectedIds: string[]
  primaryId: string
  flag: TriageFlag | ""
  note: string
}

function formatPreviewCell(value: unknown): string {
  if (value === null || value === undefined) return "—"
  if (typeof value === "string") return value
  if (typeof value === "number" || typeof value === "boolean") return String(value)
  try {
    return JSON.stringify(value)
  } catch {
    return "[object]"
  }
}

function formatShortDate(raw: string | null | undefined): string | null {
  if (!raw) return null
  const ms = Date.parse(raw)
  if (!Number.isFinite(ms)) return null
  return new Date(ms).toLocaleDateString(undefined, { month: "short", day: "numeric" })
}

function readTimestampCandidate(
  record: Record<string, unknown>,
  timestampField?: string | null,
): string | null {
  const keys = timestampField
    ? [timestampField, "submittedAt", "submitted_at", "createdAt", "created_at", "timestamp"]
    : ["submittedAt", "submitted_at", "createdAt", "created_at", "timestamp"]
  for (const key of keys) {
    if (!key || key.includes(".")) continue
    const val = record[key]
    if (typeof val === "string" && val.trim() && Number.isFinite(Date.parse(val))) {
      return val.trim()
    }
  }
  return null
}

async function readJson<T>(response: Response, fallback: string): Promise<T> {
  const body = await response.json().catch(() => ({}))
  if (!response.ok) {
    throw new Error(
      typeof (body as { error?: unknown }).error === "string"
        ? (body as { error: string }).error
        : fallback,
    )
  }
  return body as T
}

export function SubmissionTriageWorkspace({ projectId }: { projectId: string }) {
  const { orgId, summary } = useOrganisationSummary()
  const base = `/api/admin/organisations/${orgId}/projects/${projectId}/triage`
  const orgBase = `/admin/organisations/${orgId}`
  const project = summary?.projects.find((p) => p.id === projectId) ?? null
  const canManage = Boolean(summary?.canManage)
  const status = project ? projectStatus(project) : null

  const [config, setConfig] = useState<SubmissionTriageConfig | null>(null)
  const [dismissals, setDismissals] = useState<TriageDismissal[]>([])
  const [actions, setActions] = useState<TriageAction[]>([])
  const [recentRuns, setRecentRuns] = useState<TriageRunSummary[]>([])
  const [activeResult, setActiveResult] = useState<SubmissionTriageResult | null>(null)

  const [submissionsText, setSubmissionsText] = useState("")
  const [projectContext, setProjectContext] = useState("")
  const [answers, setAnswers] = useState<Record<string, string>>({})
  const [fields, setFields] = useState<TriageFieldMapping[]>([])
  const [allowRepeatNewWork, setAllowRepeatNewWork] = useState(true)
  const [allowRepMultiple, setAllowRepMultiple] = useState(true)
  const [burstWindowMinutes, setBurstWindowMinutes] = useState(10)
  const [burstThreshold, setBurstThreshold] = useState(3)

  const [resultTab, setResultTab] = useState<ResultTab>("collisions")
  const [dismissReasons, setDismissReasons] = useState<Record<string, string>>({})
  const [cardDrafts, setCardDrafts] = useState<Record<string, CardActionDraft>>({})
  const [editingActionId, setEditingActionId] = useState<string | null>(null)
  const [editingNoteText, setEditingNoteText] = useState("")
  const [manualId, setManualId] = useState("")
  const [manualFlag, setManualFlag] = useState<TriageFlag | "">("spam")
  const [manualNote, setManualNote] = useState("")
  const [busy, setBusy] = useState<string | null>(null)
  const [notice, setNotice] = useState<{ error: boolean; text: string } | null>(null)
  const [discoverySummary, setDiscoverySummary] = useState<string | null>(null)
  const [copiedJson, setCopiedJson] = useState(false)
  const [copiedCleanJson, setCopiedCleanJson] = useState(false)
  const [expandedLists, setExpandedLists] = useState<Record<string, boolean>>({})

  function syncFromConfig(next: SubmissionTriageConfig | null) {
    setConfig(next)
    if (!next) return
    setProjectContext(next.projectContext ?? "")
    setFields(next.fields ?? [])
    setAllowRepeatNewWork(next.rules.allowRepeatSubjectWithNewWork)
    setAllowRepMultiple(next.rules.allowRepresentativeMultipleSubjects)
    setBurstWindowMinutes(next.rules.burstWindowMinutes)
    setBurstThreshold(next.rules.burstThreshold)
    const nextAnswers: Record<string, string> = {}
    for (const q of next.clarifyingQuestions) {
      if (q.answer) nextAnswers[q.id] = q.answer
    }
    setAnswers(nextAnswers)
  }

  useEffect(() => {
    if (!orgId) return
    let cancelled = false
    fetch(base, { cache: "no-store" })
      .then((res) =>
        readJson<{
          config: SubmissionTriageConfig | null
          dismissals: TriageDismissal[]
          actions: TriageAction[]
          recentRuns: TriageRunSummary[]
        }>(res, "Submission triage state could not be loaded."),
      )
      .then((payload) => {
        if (cancelled) return
        syncFromConfig(payload.config)
        setDismissals(payload.dismissals ?? [])
        setActions(payload.actions ?? [])
        setRecentRuns(payload.recentRuns ?? [])
        if (payload.recentRuns?.[0]?.result) {
          setActiveResult(payload.recentRuns[0].result)
        }
      })
      .catch((err: Error) => {
        if (!cancelled) setNotice({ error: true, text: err.message })
      })
    return () => {
      cancelled = true
    }
  }, [orgId, base])

  const submissionStatuses = useMemo(
    () => computeSubmissionStatuses(actions),
    [actions],
  )

  const parsedInput = useMemo(
    () => (submissionsText.trim() ? parsePastedSubmissions(submissionsText) : null),
    [submissionsText],
  )
  const parsedRecords = parsedInput?.ok ? parsedInput.records : null
  const parsedCount = parsedRecords?.length ?? 0

  const subjectNamePaths = useMemo(
    () => (config?.fields ?? []).filter((f) => f.role === "subject_name").map((f) => f.path),
    [config],
  )

  const { submissionLabels, submissionDates } = useMemo(() => {
    const labels: Record<string, string> = {}
    const dates: Record<string, string> = {}

    const collectResult = (res: SubmissionTriageResult | null | undefined) => {
      if (!res) return
      if (res.submissionLabels) {
        for (const [id, label] of Object.entries(res.submissionLabels)) {
          if (label && !labels[id]) labels[id] = label
        }
      }
      for (const list of [res.collisions, res.groups, res.possibleSpam]) {
        for (const finding of list) {
          for (const sub of finding.submissions ?? []) {
            if (sub.label && !labels[sub.id]) labels[sub.id] = sub.label
            if (sub.submittedAt && !dates[sub.id]) dates[sub.id] = sub.submittedAt
          }
        }
      }
    }

    for (const run of recentRuns) collectResult(run.result)
    collectResult(activeResult)

    if (parsedRecords) {
      parsedRecords.forEach((rec, idx) => {
        const id = extractSubmissionRecordId(rec, config?.idField, idx)
        if (!id) return
        const label = extractSubmissionLabel(rec, subjectNamePaths)
        if (label) labels[id] = label
        const ts = readTimestampCandidate(rec, config?.timestampField)
        if (ts) dates[id] = ts
      })
    }

    return { submissionLabels: labels, submissionDates: dates }
  }, [recentRuns, activeResult, parsedRecords, config?.idField, config?.timestampField, subjectNamePaths])

  function labelForId(id: string, finding?: TriageFinding): string {
    const fromFinding = finding?.submissions?.find((s) => s.id === id)?.label
    if (fromFinding) return fromFinding
    return submissionLabels[id] ?? id
  }

  function optionLabelForId(id: string, finding?: TriageFinding): string {
    const name = labelForId(id, finding)
    const rawDate =
      finding?.submissions?.find((s) => s.id === id)?.submittedAt ?? submissionDates[id]
    const shortDate = formatShortDate(rawDate)
    if (name !== id) {
      return shortDate ? `${name} · ${shortDate} (#${id})` : `${name} (#${id})`
    }
    return shortDate ? `#${id} · ${shortDate}` : `#${id}`
  }

  function toggleExpandedList(key: string) {
    setExpandedLists((prev) => ({ ...prev, [key]: !prev[key] }))
  }

  async function refreshState() {
    const payload = await readJson<{
      config: SubmissionTriageConfig | null
      dismissals: TriageDismissal[]
      actions: TriageAction[]
      recentRuns: TriageRunSummary[]
    }>(await fetch(base, { cache: "no-store" }), "Could not refresh triage state.")
    syncFromConfig(payload.config)
    setDismissals(payload.dismissals ?? [])
    setActions(payload.actions ?? [])
    setRecentRuns(payload.recentRuns ?? [])
  }

  function handleLoadSample() {
    setNotice(null)
    setSubmissionsText(JSON.stringify(COLORS_SAMPLE_SUBMISSIONS, null, 2))
    if (!projectContext.trim()) {
      setProjectContext(COLORS_SAMPLE_CONTEXT)
    }
  }

  async function handleFileUpload(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0]
    if (!file) return
    const text = await file.text()
    setSubmissionsText(text)
    setNotice({ error: false, text: `Loaded ${file.name}.` })
  }

  async function runDiscover(includeAnswers: boolean) {
    setBusy("discover")
    setNotice(null)
    try {
      const parsedInput = parsePastedSubmissions(submissionsText)
      if (!parsedInput.ok) throw new Error(parsedInput.error)
      const records = parsedInput.records
      const answerList = includeAnswers
        ? Object.entries(answers)
            .filter(([, answer]) => answer.trim().length > 0)
            .map(([questionId, answer]) => ({ questionId, answer: answer.trim() }))
        : []

      const payload = await readJson<{
        config: SubmissionTriageConfig
        summary: string
        aiDegraded: boolean
      }>(
        await fetch(`${base}/discover`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            sampleSubmissions: records.slice(0, 50),
            projectContext,
            answers: answerList,
          }),
        }),
        "Schema discovery failed.",
      )
      syncFromConfig(payload.config)
      setDiscoverySummary(payload.summary)
      setNotice({
        error: false,
        text: payload.aiDegraded
          ? "Analyzed schema using deterministic fallback (AI unavailable)."
          : "Analyzed submission schema and updated triage rules.",
      })
    } catch (err) {
      setNotice({
        error: true,
        text: err instanceof Error ? err.message : "Schema discovery failed.",
      })
    } finally {
      setBusy(null)
    }
  }

  async function handleSaveConfig() {
    setBusy("save")
    setNotice(null)
    try {
      const updatedQuestions = (config?.clarifyingQuestions ?? []).map((q) => ({
        ...q,
        answer: answers[q.id]?.trim() || q.answer || null,
      }))
      const payload = await readJson<{ config: SubmissionTriageConfig }>(
        await fetch(`${base}/config`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            status: fields.some((f) => f.role !== "ignore") ? "ready" : "draft",
            projectContext,
            fields,
            clarifyingQuestions: updatedQuestions,
            rules: {
              allowRepeatSubjectWithNewWork: allowRepeatNewWork,
              allowRepresentativeMultipleSubjects: allowRepMultiple,
              burstWindowMinutes,
              burstThreshold,
            },
          }),
        }),
        "Could not save triage configuration.",
      )
      syncFromConfig(payload.config)
      setNotice({ error: false, text: `Saved configuration revision ${payload.config.revision}.` })
    } catch (err) {
      setNotice({
        error: true,
        text: err instanceof Error ? err.message : "Could not save configuration.",
      })
    } finally {
      setBusy(null)
    }
  }

  async function handleRunTriage() {
    setBusy("analyze")
    setNotice(null)
    try {
      const parsedInput = parsePastedSubmissions(submissionsText)
      if (!parsedInput.ok) throw new Error(parsedInput.error)
      const records = parsedInput.records
      const result = await readJson<SubmissionTriageResult>(
        await fetch(`${base}/analyze`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            submissions: records,
            projectContext,
            autoDiscover: !config,
          }),
        }),
        "Triage run failed.",
      )
      setActiveResult(result)
      await refreshState()
      setNotice({
        error: false,
        text: `Triaged ${result.summary.totalSubmissions} submissions: ${result.summary.collisionCount} collisions, ${result.summary.groupCount} groups, ${result.summary.possibleSpamCount} possible spam.`,
      })
    } catch (err) {
      setNotice({
        error: true,
        text: err instanceof Error ? err.message : "Triage run failed.",
      })
    } finally {
      setBusy(null)
    }
  }

  async function handleDismiss(finding: TriageFinding) {
    setBusy(`dismiss:${finding.fingerprint}`)
    setNotice(null)
    try {
      await readJson(
        await fetch(`${base}/dismissals`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            fingerprint: finding.fingerprint,
            category: finding.category,
            submissionIds: finding.submissionIds,
            reason: dismissReasons[finding.fingerprint] || undefined,
          }),
        }),
        "Could not dismiss finding.",
      )
      await refreshState()
      if (activeResult) {
        setActiveResult({
          ...activeResult,
          collisions: activeResult.collisions.filter((f) => f.fingerprint !== finding.fingerprint),
          groups: activeResult.groups.filter((f) => f.fingerprint !== finding.fingerprint),
          possibleSpam: activeResult.possibleSpam.filter((f) => f.fingerprint !== finding.fingerprint),
        })
      }
      setNotice({ error: false, text: "Dismissed. Future runs will remember this feedback." })
    } catch (err) {
      setNotice({
        error: true,
        text: err instanceof Error ? err.message : "Could not dismiss finding.",
      })
    } finally {
      setBusy(null)
    }
  }

  async function handleUndoDismissal(dismissalId: string) {
    setBusy(`undo:${dismissalId}`)
    setNotice(null)
    try {
      const response = await fetch(`${base}/dismissals/${dismissalId}`, {
        method: "DELETE",
      })
      if (!response.ok) throw new Error("Could not undo dismissal.")
      await refreshState()
      setNotice({ error: false, text: "Dismissal removed. Re-run triage to inspect it again." })
    } catch (err) {
      setNotice({
        error: true,
        text: err instanceof Error ? err.message : "Could not undo dismissal.",
      })
    } finally {
      setBusy(null)
    }
  }

  function openCardAction(finding: TriageFinding, mode: CardActionMode) {
    const defaultFlag: TriageFlag | "" =
      mode === "squash"
        ? finding.category === "possible_spam"
          ? "spam"
          : finding.category === "collision"
            ? "duplicate"
            : ""
        : mode === "flag"
          ? finding.category === "possible_spam"
            ? "spam"
            : finding.category === "collision"
              ? "duplicate"
              : "needs_review"
          : ""

    const existingKept = finding.submissionIds.find(
      (id) => submissionStatuses[id]?.state === "kept",
    )

    // Pick the first submission whose resolved label matches the most frequent artist name in the finding.
    let defaultPrimary = existingKept ?? finding.submissionIds[0] ?? ""
    if (!existingKept && mode === "squash" && finding.submissionIds.length > 0) {
      const labelCounts = new Map<string, number>()
      for (const id of finding.submissionIds) {
        const lbl = labelForId(id, finding)
        labelCounts.set(lbl, (labelCounts.get(lbl) ?? 0) + 1)
      }
      let topLabel = labelForId(defaultPrimary, finding)
      let topCount = 0
      for (const [lbl, count] of labelCounts.entries()) {
        if (count > topCount) {
          topCount = count
          topLabel = lbl
        }
      }
      const bestMatch = finding.submissionIds.find((id) => labelForId(id, finding) === topLabel)
      if (bestMatch) defaultPrimary = bestMatch
    }

    setCardDrafts((prev) => ({
      ...prev,
      [finding.fingerprint]: {
        mode,
        selectedIds: [...finding.submissionIds],
        primaryId: defaultPrimary,
        flag: defaultFlag,
        note: "",
      },
    }))
  }

  function closeCardAction(fingerprint: string) {
    setCardDrafts((prev) => {
      const next = { ...prev }
      delete next[fingerprint]
      return next
    })
  }

  function removeFindingFromActiveResult(fingerprint: string) {
    if (!activeResult) return
    setActiveResult({
      ...activeResult,
      collisions: activeResult.collisions.filter((f) => f.fingerprint !== fingerprint),
      groups: activeResult.groups.filter((f) => f.fingerprint !== fingerprint),
      possibleSpam: activeResult.possibleSpam.filter((f) => f.fingerprint !== fingerprint),
    })
  }

  async function handleSubmitCardAction(finding: TriageFinding) {
    const draft = cardDrafts[finding.fingerprint]
    if (!draft) return
    setBusy(`action:${finding.fingerprint}`)
    setNotice(null)
    try {
      if (draft.mode === "squash") {
        if (draft.selectedIds.length < 2) {
          throw new Error("Select at least 2 submissions to squash into one.")
        }
        const primary = draft.selectedIds.includes(draft.primaryId)
          ? draft.primaryId
          : draft.selectedIds[0]
        await readJson(
          await fetch(`${base}/actions`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              fingerprint: finding.fingerprint,
              findingCategory: finding.category,
              actionType: "squash",
              primarySubmissionId: primary,
              targetSubmissionIds: draft.selectedIds,
              flag: draft.flag || null,
              note: draft.note.trim() || null,
            }),
          }),
          "Could not squash submissions.",
        )
        removeFindingFromActiveResult(finding.fingerprint)
        closeCardAction(finding.fingerprint)
        await refreshState()
        setNotice({
          error: false,
          text: `Squashed ${draft.selectedIds.length} entries into ${labelForId(primary, finding)}${draft.flag ? ` (flagged as ${draft.flag})` : ""}.`,
        })
        return
      }

      if (draft.mode === "flag") {
        if (draft.selectedIds.length === 0) {
          throw new Error("Select at least 1 submission.")
        }
        const actionType = draft.flag ? "flag" : "note"
        if (actionType === "note" && !draft.note.trim()) {
          throw new Error("Enter a curator note or select a flag.")
        }
        await readJson(
          await fetch(`${base}/actions`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              fingerprint: finding.fingerprint,
              findingCategory: finding.category,
              actionType,
              targetSubmissionIds: draft.selectedIds,
              flag: draft.flag || null,
              note: draft.note.trim() || null,
            }),
          }),
          "Could not save flag/note.",
        )
        if (actionType === "flag") removeFindingFromActiveResult(finding.fingerprint)
        closeCardAction(finding.fingerprint)
        await refreshState()
        setNotice({
          error: false,
          text:
            actionType === "flag"
              ? `Flagged ${draft.selectedIds.length} submission(s) as ${draft.flag}.`
              : `Saved curator note on ${draft.selectedIds.length} submission(s).`,
        })
      }
    } catch (err) {
      setNotice({
        error: true,
        text: err instanceof Error ? err.message : "Could not save triage action.",
      })
    } finally {
      setBusy(null)
    }
  }

  async function handleSaveEditedNote(actionId: string) {
    setBusy(`edit-action:${actionId}`)
    setNotice(null)
    try {
      await readJson(
        await fetch(`${base}/actions/${actionId}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ note: editingNoteText.trim() || null }),
        }),
        "Could not update note.",
      )
      setEditingActionId(null)
      await refreshState()
      setNotice({ error: false, text: "Updated curator note." })
    } catch (err) {
      setNotice({
        error: true,
        text: err instanceof Error ? err.message : "Could not update note.",
      })
    } finally {
      setBusy(null)
    }
  }

  async function handleUndoAction(actionId: string) {
    setBusy(`undo-action:${actionId}`)
    setNotice(null)
    try {
      const response = await fetch(`${base}/actions/${actionId}`, { method: "DELETE" })
      if (!response.ok) throw new Error("Could not undo action.")
      await refreshState()
      setNotice({ error: false, text: "Action removed. Re-run triage to re-evaluate." })
    } catch (err) {
      setNotice({
        error: true,
        text: err instanceof Error ? err.message : "Could not undo action.",
      })
    } finally {
      setBusy(null)
    }
  }

  async function handleManualAction() {
    const id = manualId.trim()
    if (!id) {
      setNotice({ error: true, text: "Enter a submission ID to flag or add a note." })
      return
    }
    const actionType = manualFlag ? "flag" : "note"
    if (actionType === "note" && !manualNote.trim()) {
      setNotice({ error: true, text: "Enter a note or choose a flag." })
      return
    }
    setBusy("manual-action")
    setNotice(null)
    try {
      await readJson(
        await fetch(`${base}/actions`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            actionType,
            targetSubmissionIds: [id],
            flag: manualFlag || null,
            note: manualNote.trim() || null,
          }),
        }),
        "Could not save submission flag/note.",
      )
      setManualId("")
      setManualNote("")
      await refreshState()
      setNotice({ error: false, text: `Saved ${actionType} on ${labelForId(id)}.` })
    } catch (err) {
      setNotice({
        error: true,
        text: err instanceof Error ? err.message : "Could not save submission flag/note.",
      })
    } finally {
      setBusy(null)
    }
  }

  const cleanedQueue = useMemo(
    () =>
      parsedRecords
        ? buildCleanedSubmissions(parsedRecords, actions, config?.idField)
        : null,
    [parsedRecords, actions, config?.idField],
  )

  const previewColumns = useMemo(() => {
    if (!parsedRecords?.length) return []
    const keys = new Set<string>()
    for (const rec of parsedRecords.slice(0, 3)) {
      for (const key of Object.keys(rec)) keys.add(key)
    }
    return [...keys].slice(0, 6)
  }, [parsedRecords])

  const manualOptions = useMemo(
    () => Object.entries(submissionLabels).slice(0, 250),
    [submissionLabels],
  )

  const configSchemaMismatch = useMemo(() => {
    if (!config || !parsedRecords?.length) return false
    const activePaths = config.fields.filter((f) => f.role !== "ignore").map((f) => f.path)
    if (activePaths.length === 0) return false
    const topKeys = new Set<string>()
    for (const rec of parsedRecords.slice(0, 10)) {
      for (const k of Object.keys(rec)) topKeys.add(k)
    }
    return !activePaths.some((p) => {
      const root = p.split(".")[0]?.replace(/\[\]$/, "")
      return Boolean(root && topKeys.has(root))
    })
  }, [config, parsedRecords])

  function renderArtistPill(
    id: string,
    opts?: {
      prefix?: string
      suffix?: string
      finding?: TriageFinding
      keyPrefix?: string
    },
  ) {
    const name = labelForId(id, opts?.finding)
    const hasDistinctName = name !== id
    return (
      <span
        key={opts?.keyPrefix ? `${opts.keyPrefix}-${id}` : id}
        className={triage.idPill}
        title={`Submission ID: ${id}`}
      >
        {opts?.prefix ? `${opts.prefix} ` : null}
        <span>{name}</span>
        {hasDistinctName ? <span className={triage.pillMeta}>#{id}</span> : null}
        {opts?.suffix ?? null}
      </span>
    )
  }

  function renderEntryPills(
    ids: string[],
    listKey: string,
    opts?: {
      finding?: TriageFinding
      showFlags?: boolean
      prefix?: string
    },
  ) {
    const isExpanded = Boolean(expandedLists[listKey])
    if (ids.length > 6 && !isExpanded) {
      const grouped = new Map<string, { label: string; ids: string[]; flags: Set<string> }>()
      for (const id of ids) {
        const label = labelForId(id, opts?.finding)
        const existing = grouped.get(label)
        const st = opts?.showFlags ? submissionStatuses[id] : undefined
        if (existing) {
          existing.ids.push(id)
          if (st) st.flags.forEach((f) => existing.flags.add(f))
        } else {
          grouped.set(label, {
            label,
            ids: [id],
            flags: new Set(st?.flags ?? []),
          })
        }
      }
      return (
        <>
          {[...grouped.values()].map((group) => {
            if (group.ids.length === 1) {
              const singleId = group.ids[0]
              const st = opts?.showFlags ? submissionStatuses[singleId] : undefined
              return renderArtistPill(singleId, {
                prefix: opts?.prefix,
                suffix: st?.flags.length ? ` · ${st.flags.join(",")}` : undefined,
                finding: opts?.finding,
                keyPrefix: listKey,
              })
            }
            const flagText = group.flags.size > 0 ? ` · ${[...group.flags].join(",")}` : ""
            return (
              <span
                key={`${listKey}-grp-${group.label}`}
                className={triage.idPill}
                title={`Submission IDs: ${group.ids.slice(0, 15).join(", ")}${group.ids.length > 15 ? ` (+${group.ids.length - 15} more)` : ""}`}
              >
                {opts?.prefix ? `${opts.prefix} ` : null}
                <span>{group.label}</span>
                <span className={triage.pillMeta}>×{group.ids.length}</span>
                {flagText}
              </span>
            )
          })}
          <button
            type="button"
            className={triage.expandPill}
            onClick={() => toggleExpandedList(listKey)}
          >
            Show all {ids.length}
          </button>
        </>
      )
    }

    return (
      <>
        {ids.map((id) => {
          const st = opts?.showFlags ? submissionStatuses[id] : undefined
          return renderArtistPill(id, {
            prefix: opts?.prefix,
            suffix: st?.flags.length ? ` · ${st.flags.join(",")}` : undefined,
            finding: opts?.finding,
            keyPrefix: listKey,
          })
        })}
        {ids.length > 6 ? (
          <button
            type="button"
            className={triage.expandPill}
            onClick={() => toggleExpandedList(listKey)}
          >
            Group by artist
          </button>
        ) : null}
      </>
    )
  }

  function renderFindings(items: TriageFinding[], emptyLabel: string) {
    if (items.length === 0) {
      return <p className={styles.empty}>{emptyLabel}</p>
    }
    return (
      <div className={triage.findingList}>
        {items.map((finding) => {
          const badgeClass =
            finding.confidence === "high"
              ? triage.badgeHigh
              : finding.confidence === "medium"
                ? triage.badgeMedium
                : triage.badgeLow
          const draft = cardDrafts[finding.fingerprint]
          const isBusy =
            busy === `action:${finding.fingerprint}` ||
            busy === `dismiss:${finding.fingerprint}`
          const hasIdentityConflict = finding.evidence.some(
            (e) => e.kind === "conflicting_identities",
          )
          return (
            <article key={finding.id} className={triage.findingCard}>
              <div className={triage.findingTop}>
                <div>
                  <h3 className={triage.findingTitle}>{finding.title}</h3>
                  <div className={triage.pillGroup} style={{ marginTop: 8 }}>
                    {renderEntryPills(finding.submissionIds, `finding:${finding.fingerprint}`, {
                      finding,
                      showFlags: true,
                    })}
                  </div>
                </div>
                <div className={triage.pillGroup}>
                  {hasIdentityConflict ? (
                    <span className={triage.badgeMedium}>Possible multiple artists</span>
                  ) : null}
                  <span className={badgeClass}>{finding.confidence} confidence</span>
                </div>
              </div>

              <p style={{ margin: 0, lineHeight: 1.5 }}>{finding.reasoning}</p>

              {finding.evidence.length > 0 ? (
                <ul className={triage.evidenceList}>
                  {finding.evidence.map((ev, idx) => (
                    <li key={`${ev.kind}-${idx}`}>
                      <code>{ev.fieldPath}</code>: {ev.value} ({ev.kind.replaceAll("_", " ")})
                    </li>
                  ))}
                </ul>
              ) : null}

              {finding.repeatedWorks.length > 0 || finding.newWorks.length > 0 ? (
                <div className={triage.worksRow}>
                  {finding.repeatedWorks.map((w) => (
                    <span key={`rep-${w}`} className={triage.badgeMedium}>
                      Repeated: {w}
                    </span>
                  ))}
                  {finding.newWorks.map((w) => (
                    <span key={`new-${w}`} className={triage.badgeInfo}>
                      New work: {w}
                    </span>
                  ))}
                </div>
              ) : null}

              <div className={triage.actionBox}>
                <strong>Suggested:</strong> {finding.recommendedAction}
              </div>

              <div className={triage.rowFlex}>
                {finding.submissionIds.length >= 2 ? (
                  <button
                    type="button"
                    className={
                      finding.category === "collision" || finding.category === "possible_spam"
                        ? styles.primary
                        : styles.secondary
                    }
                    disabled={isBusy}
                    onClick={() =>
                      draft?.mode === "squash"
                        ? closeCardAction(finding.fingerprint)
                        : openCardAction(finding, "squash")
                    }
                  >
                    Squash all {finding.submissionIds.length} into one
                  </button>
                ) : null}
                <button
                  type="button"
                  className={styles.secondary}
                  disabled={isBusy}
                  onClick={() =>
                    draft?.mode === "flag"
                      ? closeCardAction(finding.fingerprint)
                      : openCardAction(finding, "flag")
                  }
                >
                  Flag / add note
                </button>
                <button
                  type="button"
                  className={styles.secondary}
                  disabled={isBusy}
                  onClick={() =>
                    draft?.mode === "dismiss"
                      ? closeCardAction(finding.fingerprint)
                      : openCardAction(finding, "dismiss")
                  }
                >
                  Dismiss
                </button>
              </div>

              {draft?.mode === "squash" ? (
                <div className={triage.actionDrawer}>
                  <div className={triage.fieldGrid}>
                    <label className={triage.labelStack}>
                      Primary entry to keep
                      <select
                        className={triage.select}
                        value={draft.primaryId}
                        onChange={(e) =>
                          setCardDrafts((prev) => ({
                            ...prev,
                            [finding.fingerprint]: {
                              ...draft,
                              primaryId: e.target.value,
                            },
                          }))
                        }
                      >
                        {draft.selectedIds.map((id) => (
                          <option key={id} value={id}>
                            {optionLabelForId(id, finding)}
                          </option>
                        ))}
                      </select>
                    </label>

                    <label className={triage.labelStack}>
                      Flag kept &amp; squashed entries
                      <select
                        className={triage.select}
                        value={draft.flag}
                        onChange={(e) =>
                          setCardDrafts((prev) => ({
                            ...prev,
                            [finding.fingerprint]: {
                              ...draft,
                              flag: e.target.value as TriageFlag | "",
                            },
                          }))
                        }
                      >
                        <option value="">No flag</option>
                        {TRIAGE_FLAGS.map((fl) => (
                          <option key={fl} value={fl}>
                            {FLAG_LABELS[fl]}
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>

                  <div className={triage.labelStack}>
                    <span>Submissions included in squash ({draft.selectedIds.length} selected)</span>
                    <div className={triage.pillGroup}>
                      {(expandedLists[`drawer:${finding.fingerprint}`] ||
                      finding.submissionIds.length <= 12
                        ? finding.submissionIds
                        : finding.submissionIds.slice(0, 12)
                      ).map((id) => {
                        const checked = draft.selectedIds.includes(id)
                        const name = labelForId(id, finding)
                        return (
                          <label
                            key={id}
                            className={checked ? triage.checkPillActive : triage.checkPill}
                            title={`Submission ID: ${id}`}
                          >
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => {
                                const nextIds = checked
                                  ? draft.selectedIds.filter((x) => x !== id)
                                  : [...draft.selectedIds, id]
                                const nextPrimary = nextIds.includes(draft.primaryId)
                                  ? draft.primaryId
                                  : nextIds[0] ?? ""
                                setCardDrafts((prev) => ({
                                  ...prev,
                                  [finding.fingerprint]: {
                                    ...draft,
                                    selectedIds: nextIds,
                                    primaryId: nextPrimary,
                                  },
                                }))
                              }}
                              hidden
                            />
                            <span>{name}</span>
                            {name !== id ? <span className={triage.pillMeta}>#{id}</span> : null}
                          </label>
                        )
                      })}
                      {finding.submissionIds.length > 12 ? (
                        <button
                          type="button"
                          className={triage.expandPill}
                          onClick={() => toggleExpandedList(`drawer:${finding.fingerprint}`)}
                        >
                          {expandedLists[`drawer:${finding.fingerprint}`]
                            ? "Show fewer"
                            : `Show all ${finding.submissionIds.length}`}
                        </button>
                      ) : null}
                    </div>
                  </div>

                  <label className={triage.labelStack}>
                    Curator note
                    <input
                      className={triage.input}
                      placeholder="e.g. Didi B spammed across multiple entries — squashed into one"
                      value={draft.note}
                      onChange={(e) =>
                        setCardDrafts((prev) => ({
                          ...prev,
                          [finding.fingerprint]: { ...draft, note: e.target.value },
                        }))
                      }
                    />
                  </label>

                  <div className={triage.rowFlex}>
                    <button
                      type="button"
                      className={styles.primary}
                      disabled={isBusy || draft.selectedIds.length < 2}
                      onClick={() => void handleSubmitCardAction(finding)}
                    >
                      {isBusy
                        ? "Squashing…"
                        : `Squash ${draft.selectedIds.length} entries into ${labelForId(draft.primaryId, finding)}`}
                    </button>
                    <button
                      type="button"
                      className={styles.secondary}
                      onClick={() => closeCardAction(finding.fingerprint)}
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              ) : null}

              {draft?.mode === "flag" ? (
                <div className={triage.actionDrawer}>
                  <div className={triage.fieldGrid}>
                    <label className={triage.labelStack}>
                      Flag
                      <select
                        className={triage.select}
                        value={draft.flag}
                        onChange={(e) =>
                          setCardDrafts((prev) => ({
                            ...prev,
                            [finding.fingerprint]: {
                              ...draft,
                              flag: e.target.value as TriageFlag | "",
                            },
                          }))
                        }
                      >
                        <option value="">Note only (no flag)</option>
                        {TRIAGE_FLAGS.map((fl) => (
                          <option key={fl} value={fl}>
                            {FLAG_LABELS[fl]}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className={triage.labelStack}>
                      Curator note
                      <input
                        className={triage.input}
                        placeholder="Add context about spam or why this was flagged"
                        value={draft.note}
                        onChange={(e) =>
                          setCardDrafts((prev) => ({
                            ...prev,
                            [finding.fingerprint]: { ...draft, note: e.target.value },
                          }))
                        }
                      />
                    </label>
                  </div>

                  <div className={triage.labelStack}>
                    <span>Apply to submissions</span>
                    <div className={triage.pillGroup}>
                      {(expandedLists[`drawer:${finding.fingerprint}`] ||
                      finding.submissionIds.length <= 12
                        ? finding.submissionIds
                        : finding.submissionIds.slice(0, 12)
                      ).map((id) => {
                        const checked = draft.selectedIds.includes(id)
                        const name = labelForId(id, finding)
                        return (
                          <label
                            key={id}
                            className={checked ? triage.checkPillActive : triage.checkPill}
                            title={`Submission ID: ${id}`}
                          >
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => {
                                const nextIds = checked
                                  ? draft.selectedIds.filter((x) => x !== id)
                                  : [...draft.selectedIds, id]
                                setCardDrafts((prev) => ({
                                  ...prev,
                                  [finding.fingerprint]: { ...draft, selectedIds: nextIds },
                                }))
                              }}
                              hidden
                            />
                            <span>{name}</span>
                            {name !== id ? <span className={triage.pillMeta}>#{id}</span> : null}
                          </label>
                        )
                      })}
                      {finding.submissionIds.length > 12 ? (
                        <button
                          type="button"
                          className={triage.expandPill}
                          onClick={() => toggleExpandedList(`drawer:${finding.fingerprint}`)}
                        >
                          {expandedLists[`drawer:${finding.fingerprint}`]
                            ? "Show fewer"
                            : `Show all ${finding.submissionIds.length}`}
                        </button>
                      ) : null}
                    </div>
                  </div>

                  <div className={triage.rowFlex}>
                    <button
                      type="button"
                      className={styles.primary}
                      disabled={isBusy || draft.selectedIds.length === 0}
                      onClick={() => void handleSubmitCardAction(finding)}
                    >
                      {isBusy ? "Saving…" : "Save flag & note"}
                    </button>
                    <button
                      type="button"
                      className={styles.secondary}
                      onClick={() => closeCardAction(finding.fingerprint)}
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              ) : null}

              {draft?.mode === "dismiss" ? (
                <div className={triage.actionDrawer}>
                  <div className={triage.rowFlex}>
                    <input
                      className={triage.input}
                      style={{ maxWidth: 360 }}
                      placeholder="Optional dismissal note (e.g. different artists)"
                      value={dismissReasons[finding.fingerprint] ?? ""}
                      onChange={(e) =>
                        setDismissReasons((prev) => ({
                          ...prev,
                          [finding.fingerprint]: e.target.value,
                        }))
                      }
                    />
                    <button
                      type="button"
                      className={styles.primary}
                      disabled={isBusy}
                      onClick={() => void handleDismiss(finding)}
                    >
                      {isBusy ? "Dismissing…" : "Confirm dismiss"}
                    </button>
                    <button
                      type="button"
                      className={styles.secondary}
                      onClick={() => closeCardAction(finding.fingerprint)}
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              ) : null}
            </article>
          )
        })}
      </div>
    )
  }

  return (
    <div className={styles.page}>
      <Link
        href={`${orgBase}/projects`}
        className={styles.link}
        style={{ display: "inline-flex", alignItems: "center", gap: 6, marginBottom: -16 }}
      >
        <ArrowLeft size={14} aria-hidden="true" /> Projects
      </Link>

      <header className={styles.header}>
        <div>
          <h1 className={styles.title}>Submission triage</h1>
          {project && status ? (
            <p className={styles.subtitle} style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <span className={status.dot} aria-hidden="true" />
              {project.name} · {status.label}
              {config ? ` · Config rev ${config.revision} (${config.status})` : ""}
            </p>
          ) : (
            <p className={styles.subtitle}>
              Teach Groucho your submission shape, answer quick clarifying questions, and triage batches for collisions, related groups, and spam.
            </p>
          )}
        </div>
      </header>

      <nav className={styles.tabs} aria-label="Project">
        <Link className={styles.tab} href={`${orgBase}/projects/${projectId}/edit`}>Edit project</Link>
        {canManage && project?.demoAvailable ? (
          <Link className={styles.tab} href={`${orgBase}/projects/${projectId}/demo`}>Demo</Link>
        ) : null}
        <Link className={styles.tab} href={`${orgBase}/projects/${projectId}`}>Integrations</Link>
        <span className={styles.tabActive} aria-current="page">Submission triage</span>
        <Link className={styles.tab} href={`${orgBase}/integrations/conversations?project=${projectId}`}>
          Conversation diagnostics
        </Link>
        <Link className={styles.tab} href={`${orgBase}/advanced?project=${projectId}`}>Advanced</Link>
      </nav>

      {notice ? (
        <p className={notice.error ? styles.error : styles.notice} role="alert">
          {notice.text}
        </p>
      ) : null}

      {canManage && <ArtistIntelligence key={base + "/intelligence"} endpoint={base + "/intelligence"} />}

      {/* Step 1: Submissions Input & Context */}
      <section className={triage.panel}>
        <div className={triage.panelHeader}>
          <div>
            <span className={triage.stepTag}>Step 1</span>
            <h2 className={triage.panelTitle} style={{ marginTop: 6 }}>
              Submissions &amp; project context
            </h2>
          </div>
          <div className={triage.rowFlex}>
            <button type="button" className={styles.secondary} onClick={handleLoadSample}>
              Load COLORS sample
            </button>
            <label className={styles.secondary}>
              Upload JSON / CSV / TSV
              <input
                type="file"
                accept=".json,.ndjson,.jsonl,.csv,.tsv,application/json,text/csv,text/tab-separated-values"
                onChange={(e) => void handleFileUpload(e)}
                hidden
              />
            </label>
            {submissionsText.trim() ? (
              <button
                type="button"
                className={styles.secondary}
                onClick={() => {
                  setSubmissionsText("")
                  setNotice(null)
                }}
              >
                Clear
              </button>
            ) : null}
          </div>
        </div>

        <label className={triage.labelStack}>
          Project context &amp; triage expectations
          <textarea
            className={triage.textarea}
            rows={3}
            placeholder="Describe what these submissions are and how duplicates, returning artists, representatives, or spam should be treated."
            value={projectContext}
            onChange={(e) => setProjectContext(e.target.value)}
            disabled={!canManage}
          />
        </label>

        <label className={triage.labelStack}>
          <span>
            Paste submission data — JSON, NDJSON, CSV, or spreadsheet rows (TSV){" "}
            {parsedInput?.ok ? (
              <strong style={{ color: "var(--foreground)" }}>
                · {parsedCount} {parsedCount === 1 ? "record" : "records"} detected ({parsedInput.format.toUpperCase()})
              </strong>
            ) : null}
          </span>
          <textarea
            className={triage.textareaMono}
            placeholder={'Paste a JSON array, single JSON object, NDJSON, CSV, or copy-pasted spreadsheet rows:\n[{"externalId": "123", "subject": {"name": "..."}, "works": [...]}]'}
            value={submissionsText}
            onChange={(e) => setSubmissionsText(e.target.value)}
          />
        </label>

        {parsedInput && !parsedInput.ok ? (
          <p className={styles.error} role="alert" style={{ margin: 0 }}>
            {parsedInput.error}
          </p>
        ) : null}

        {parsedRecords && previewColumns.length > 0 ? (
          <div className={triage.previewBox}>
            <div className={triage.previewHeader}>
              <span>
                Parsed preview (showing first {Math.min(3, parsedRecords.length)} of {parsedCount})
              </span>
              <span className={styles.mono}>
                {previewColumns.join(", ")}
              </span>
            </div>
            <table className={triage.previewTable}>
              <thead>
                <tr>
                  {previewColumns.map((col) => (
                    <th key={col}>{col}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {parsedRecords.slice(0, 3).map((rec, idx) => (
                  <tr key={idx}>
                    {previewColumns.map((col) => (
                      <td key={col}>{formatPreviewCell(rec[col])}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : null}

        {configSchemaMismatch ? (
          <p className={styles.notice} role="status" style={{ margin: 0 }}>
            These submissions have different columns than your saved schema mapping. Click{" "}
            <strong>Analyze data shape</strong> first to map the new fields before running triage.
          </p>
        ) : null}

        <div className={triage.rowFlex}>
          {canManage ? (
            <button
              type="button"
              className={styles.secondary}
              disabled={busy !== null || !parsedInput?.ok}
              onClick={() => void runDiscover(false)}
            >
              {busy === "discover" ? "Inspecting shape…" : "Analyze data shape"}
            </button>
          ) : null}
          <button
            type="button"
            className={styles.primary}
            disabled={busy !== null || !parsedInput?.ok}
            onClick={() => void handleRunTriage()}
          >
            {busy === "analyze"
              ? "Running triage…"
              : parsedCount
                ? `Run triage on ${parsedCount} submissions`
                : "Run triage"}
          </button>
        </div>
      </section>

      {/* Step 2: AI Clarifying Questions & Field Roles */}
      {config ? (
        <section className={triage.panel}>
          <div className={triage.panelHeader}>
            <div>
              <span className={triage.stepTag}>Step 2</span>
              <h2 className={triage.panelTitle} style={{ marginTop: 6 }}>
                Schema mapping &amp; clarifying questions
              </h2>
            </div>
            {discoverySummary ? (
              <span className={styles.secondaryText}>{discoverySummary}</span>
            ) : null}
          </div>

          {config.clarifyingQuestions.length > 0 ? (
            <div style={{ display: "grid", gap: 12 }}>
              {config.clarifyingQuestions.map((q) => (
                <div key={q.id} className={triage.questionCard}>
                  <p className={triage.questionTitle}>{q.question}</p>
                  {q.whyItMatters ? <p className={triage.questionWhy}>{q.whyItMatters}</p> : null}
                  {q.suggestedOptions.length > 0 ? (
                    <div className={triage.pillGroup}>
                      {q.suggestedOptions.map((opt) => (
                        <button
                          key={opt}
                          type="button"
                          disabled={!canManage}
                          className={
                            answers[q.id] === opt ? triage.optionPillActive : triage.optionPill
                          }
                          onClick={() => setAnswers((prev) => ({ ...prev, [q.id]: opt }))}
                        >
                          {opt}
                        </button>
                      ))}
                    </div>
                  ) : null}
                  <input
                    className={triage.input}
                    placeholder="Type an answer or pick an option above"
                    value={answers[q.id] ?? ""}
                    disabled={!canManage}
                    onChange={(e) =>
                      setAnswers((prev) => ({ ...prev, [q.id]: e.target.value }))
                    }
                  />
                </div>
              ))}
              {canManage ? (
                <div className={triage.rowFlex}>
                  <button
                    type="button"
                    className={styles.secondary}
                    disabled={busy !== null || !parsedInput?.ok}
                    onClick={() => void runDiscover(true)}
                  >
                    {busy === "discover" ? "Applying answers…" : "Apply answers & refine"}
                  </button>
                </div>
              ) : null}
            </div>
          ) : null}

          <div className={triage.rulesGrid}>
            <label className={triage.checkboxRow}>
              <input
                type="checkbox"
                checked={allowRepeatNewWork}
                disabled={!canManage}
                onChange={(e) => setAllowRepeatNewWork(e.target.checked)}
              />
              <span>Group returning subjects with new works instead of flagging collisions</span>
            </label>
            <label className={triage.checkboxRow}>
              <input
                type="checkbox"
                checked={allowRepMultiple}
                disabled={!canManage}
                onChange={(e) => setAllowRepMultiple(e.target.checked)}
              />
              <span>Allow representatives/managers to submit multiple distinct subjects</span>
            </label>
            <label className={triage.labelStack}>
              Burst threshold (submissions)
              <input
                type="number"
                min={2}
                max={50}
                className={triage.input}
                value={burstThreshold}
                disabled={!canManage}
                onChange={(e) => setBurstThreshold(Number(e.target.value) || 3)}
              />
            </label>
            <label className={triage.labelStack}>
              Burst window (minutes)
              <input
                type="number"
                min={1}
                max={1440}
                className={triage.input}
                value={burstWindowMinutes}
                disabled={!canManage}
                onChange={(e) => setBurstWindowMinutes(Number(e.target.value) || 10)}
              />
            </label>
          </div>

          {fields.length > 0 ? (
            <div className={styles.table}>
              <div className={styles.tableInner}>
                <div className={styles.head} style={FIELD_COLUMNS}>
                  <span>Field path</span>
                  <span>Type</span>
                  <span>Role</span>
                  <span>Notes / sample</span>
                </div>
                {fields.map((field, idx) => {
                  const shapeInfo = config.sampleShape?.fields.find((s) => s.path === field.path)
                  return (
                    <div key={field.path} className={styles.row} style={FIELD_COLUMNS}>
                      <span className={styles.mono}>{field.path}</span>
                      <span className={styles.secondaryText}>
                        {shapeInfo?.valueType ?? "string"}
                      </span>
                      <span>
                        <select
                          className={triage.select}
                          value={field.role}
                          disabled={!canManage}
                          onChange={(e) => {
                            const nextRole = e.target.value as TriageFieldRole
                            setFields((prev) =>
                              prev.map((item, i) =>
                                i === idx ? { ...item, role: nextRole } : item,
                              ),
                            )
                          }}
                        >
                          {TRIAGE_FIELD_ROLES.map((role) => (
                            <option key={role} value={role}>
                              {ROLE_LABELS[role]}
                            </option>
                          ))}
                        </select>
                      </span>
                      <span className={styles.secondaryText}>
                        {field.notes ?? shapeInfo?.sampleValues.slice(0, 2).join(", ") ?? "—"}
                      </span>
                    </div>
                  )
                })}
              </div>
            </div>
          ) : null}

          {canManage ? (
            <div className={triage.rowFlex}>
              <button
                type="button"
                className={styles.primary}
                disabled={busy !== null}
                onClick={() => void handleSaveConfig()}
              >
                {busy === "save" ? "Saving…" : "Save configuration"}
              </button>
            </div>
          ) : null}
        </section>
      ) : null}

      {canManage && config && <ArtistProfilePanel key={base} endpoint={base + "/assessment"} />}

      {/* Step 3: Results */}
      {activeResult ? (
        <section className={triage.panel}>
          <div className={triage.panelHeader}>
            <div>
              <span className={triage.stepTag}>Step 3</span>
              <h2 className={triage.panelTitle} style={{ marginTop: 6 }}>
                Triage findings
              </h2>
            </div>
            {recentRuns.length > 1 ? (
              <select
                className={triage.select}
                style={{ maxWidth: 280 }}
                aria-label="Select triage run"
                value={activeResult.runId ?? ""}
                onChange={(e) => {
                  const found = recentRuns.find((r) => r.id === e.target.value)
                  if (found) setActiveResult(found.result)
                }}
              >
                {recentRuns.map((run) => (
                  <option key={run.id} value={run.id}>
                    {new Date(run.createdAt).toLocaleString()} ({run.submissionCount} items)
                  </option>
                ))}
              </select>
            ) : null}
          </div>

          <dl className={styles.stats} style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(140px, 1fr))", border: "1px solid var(--border)", borderRadius: "var(--radius-panel)" }}>
            <div className={styles.stat}>
              <dt>Submissions</dt>
              <dd>{activeResult.summary.totalSubmissions}</dd>
            </div>
            <div className={styles.stat}>
              <dt>Collisions</dt>
              <dd className={activeResult.summary.collisionCount ? styles.attention : undefined}>
                {activeResult.summary.collisionCount}
              </dd>
            </div>
            <div className={styles.stat}>
              <dt>Related groups</dt>
              <dd>{activeResult.summary.groupCount}</dd>
            </div>
            <div className={styles.stat}>
              <dt>Possible spam</dt>
              <dd className={activeResult.summary.possibleSpamCount ? styles.attention : undefined}>
                {activeResult.summary.possibleSpamCount}
              </dd>
            </div>
            <div className={styles.stat}>
              <dt>Actions taken</dt>
              <dd>{actions.length}</dd>
            </div>
            <div className={styles.stat}>
              <dt>Dismissed</dt>
              <dd className={styles.dim}>{dismissals.length}</dd>
            </div>
          </dl>

          {activeResult.summary.aiDegraded ? (
            <p className={styles.notice}>
              AI cluster reasoning was unavailable for part of this run; deterministic baseline explanations are shown.
            </p>
          ) : null}

          <nav className={styles.tabs} aria-label="Triage categories">
            <button
              type="button"
              className={resultTab === "collisions" ? styles.tabActive : styles.tab}
              onClick={() => setResultTab("collisions")}
            >
              Collisions ({activeResult.collisions.length})
            </button>
            <button
              type="button"
              className={resultTab === "groups" ? styles.tabActive : styles.tab}
              onClick={() => setResultTab("groups")}
            >
              Related groups ({activeResult.groups.length})
            </button>
            <button
              type="button"
              className={resultTab === "possible_spam" ? styles.tabActive : styles.tab}
              onClick={() => setResultTab("possible_spam")}
            >
              Possible spam ({activeResult.possibleSpam.length})
            </button>
            <button
              type="button"
              className={resultTab === "actions" ? styles.tabActive : styles.tab}
              onClick={() => setResultTab("actions")}
            >
              Actions taken ({actions.length})
            </button>
            {cleanedQueue ? (
              <button
                type="button"
                className={resultTab === "cleaned" ? styles.tabActive : styles.tab}
                onClick={() => setResultTab("cleaned")}
              >
                Clean queue ({cleanedQueue.keptCount})
              </button>
            ) : null}
            <button
              type="button"
              className={resultTab === "dismissed" ? styles.tabActive : styles.tab}
              onClick={() => setResultTab("dismissed")}
            >
              Dismissed ({dismissals.length})
            </button>
            <button
              type="button"
              className={resultTab === "raw" ? styles.tabActive : styles.tab}
              onClick={() => setResultTab("raw")}
            >
              Raw JSON
            </button>
          </nav>

          {resultTab === "collisions"
            ? renderFindings(activeResult.collisions, "No duplicate collisions detected.")
            : null}
          {resultTab === "groups"
            ? renderFindings(activeResult.groups, "No related submission groups detected.")
            : null}
          {resultTab === "possible_spam"
            ? renderFindings(activeResult.possibleSpam, "No spam bursts or copy-paste patterns detected.")
            : null}

          {resultTab === "actions" ? (
            <div style={{ display: "grid", gap: 16 }}>
              {actions.length === 0 ? (
                <p className={styles.empty}>
                  No squash, flag, or note actions recorded yet. Use Squash into one or Flag / add note on any finding, or add one below.
                </p>
              ) : (
                <div className={triage.findingList}>
                  {actions.map((act) => (
                    <div key={act.id} className={triage.findingCard}>
                      <div className={triage.findingTop}>
                        <div>
                          <div className={triage.pillGroup}>
                            <span
                              className={
                                act.actionType === "squash"
                                  ? triage.badgeSuccess
                                  : act.flag === "spam"
                                    ? triage.badgeHigh
                                    : triage.badgeInfo
                              }
                            >
                              {act.actionType === "squash" && act.primarySubmissionId
                                ? `Squashed into ${labelForId(act.primarySubmissionId)}`
                                : act.actionType === "flag"
                                  ? `Flagged: ${act.flag}`
                                  : "Curator note"}
                            </span>
                            {act.actionType === "squash" && act.flag ? (
                              <span className={triage.badgeHigh}>Flag: {act.flag}</span>
                            ) : null}
                          </div>
                          <div className={triage.pillGroup} style={{ marginTop: 8 }}>
                            {act.primarySubmissionId
                              ? renderArtistPill(act.primarySubmissionId, {
                                  prefix: "Kept:",
                                  keyPrefix: `act-kept-${act.id}`,
                                })
                              : null}
                            {renderEntryPills(
                              act.actionType === "squash"
                                ? act.squashedSubmissionIds
                                : act.targetSubmissionIds,
                              `action:${act.id}`,
                              {
                                prefix: act.actionType === "squash" ? "Squashed:" : undefined,
                              },
                            )}
                          </div>
                        </div>
                        <div className={triage.rowFlex}>
                          <button
                            type="button"
                            className={styles.secondary}
                            onClick={() => {
                              if (editingActionId === act.id) {
                                setEditingActionId(null)
                              } else {
                                setEditingActionId(act.id)
                                setEditingNoteText(act.note ?? "")
                              }
                            }}
                          >
                            {editingActionId === act.id ? "Cancel" : act.note ? "Edit note" : "Add note"}
                          </button>
                          <button
                            type="button"
                            className={styles.secondary}
                            disabled={busy === `undo-action:${act.id}`}
                            onClick={() => void handleUndoAction(act.id)}
                          >
                            {busy === `undo-action:${act.id}` ? "Removing…" : "Undo"}
                          </button>
                        </div>
                      </div>

                      {editingActionId === act.id ? (
                        <div className={triage.rowFlex}>
                          <input
                            className={triage.input}
                            style={{ maxWidth: 420 }}
                            placeholder="Curator note"
                            value={editingNoteText}
                            onChange={(e) => setEditingNoteText(e.target.value)}
                          />
                          <button
                            type="button"
                            className={styles.primary}
                            disabled={busy === `edit-action:${act.id}`}
                            onClick={() => void handleSaveEditedNote(act.id)}
                          >
                            {busy === `edit-action:${act.id}` ? "Saving…" : "Save note"}
                          </button>
                        </div>
                      ) : act.note ? (
                        <div className={triage.noteBox}>{act.note}</div>
                      ) : null}

                      <p style={{ margin: 0 }} className={styles.secondaryText}>
                        {act.actorId ? `By ${act.actorId} · ` : ""}
                        {new Date(act.createdAt).toLocaleString()}
                      </p>
                    </div>
                  ))}
                </div>
              )}

              <div className={triage.findingCard}>
                <h3 className={triage.findingTitle}>Flag or note any submission</h3>
                <div className={triage.fieldGrid}>
                  <label className={triage.labelStack}>
                    Artist or submission ID
                    <input
                      className={triage.input}
                      list="triage-submission-options"
                      placeholder="Pick an artist or type a submission ID"
                      value={manualId}
                      onChange={(e) => setManualId(e.target.value)}
                    />
                    <datalist id="triage-submission-options">
                      {manualOptions.map(([id, label]) => (
                        <option key={id} value={id}>
                          {label !== id ? `${label} (#${id})` : id}
                        </option>
                      ))}
                    </datalist>
                  </label>
                  <label className={triage.labelStack}>
                    Flag
                    <select
                      className={triage.select}
                      value={manualFlag}
                      onChange={(e) => setManualFlag(e.target.value as TriageFlag | "")}
                    >
                      <option value="">Note only</option>
                      {TRIAGE_FLAGS.map((fl) => (
                        <option key={fl} value={fl}>
                          {FLAG_LABELS[fl]}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className={triage.labelStack}>
                    Note
                    <input
                      className={triage.input}
                      placeholder="Reason or context for curators"
                      value={manualNote}
                      onChange={(e) => setManualNote(e.target.value)}
                    />
                  </label>
                </div>
                <div>
                  <button
                    type="button"
                    className={styles.secondary}
                    disabled={busy === "manual-action"}
                    onClick={() => void handleManualAction()}
                  >
                    {busy === "manual-action" ? "Saving…" : "Save flag / note"}
                  </button>
                </div>
              </div>
            </div>
          ) : null}

          {resultTab === "cleaned" && cleanedQueue ? (
            <div style={{ display: "grid", gap: 12 }}>
              <div className={triage.panelHeader}>
                <p style={{ margin: 0 }} className={styles.secondaryText}>
                  {cleanedQueue.originalCount} pasted submissions →{" "}
                  <strong>{cleanedQueue.keptCount} entries</strong> after squashing (
                  {cleanedQueue.squashedCount} squashed, {cleanedQueue.flaggedCount} flagged).
                </p>
                <div className={triage.rowFlex}>
                  <button
                    type="button"
                    className={styles.secondary}
                    onClick={() => {
                      void navigator.clipboard
                        ?.writeText(JSON.stringify(cleanedQueue.cleaned, null, 2))
                        .then(() => setCopiedCleanJson(true))
                    }}
                  >
                    {copiedCleanJson ? "Copied cleaned JSON" : "Copy cleaned JSON"}
                  </button>
                  <button
                    type="button"
                    className={styles.secondary}
                    onClick={() => {
                      const blob = new Blob(
                        [JSON.stringify(cleanedQueue.cleaned, null, 2)],
                        { type: "application/json" },
                      )
                      const url = URL.createObjectURL(blob)
                      const a = document.createElement("a")
                      a.href = url
                      a.download = "cleaned-submissions.json"
                      a.click()
                      URL.revokeObjectURL(url)
                    }}
                  >
                    Download JSON
                  </button>
                </div>
              </div>

              <div className={triage.previewBox}>
                <table className={triage.previewTable}>
                  <thead>
                    <tr>
                      <th>Artist</th>
                      <th>Status</th>
                      <th>Flags</th>
                      <th>Curator notes</th>
                      <th>ID</th>
                    </tr>
                  </thead>
                  <tbody>
                    {cleanedQueue.cleaned.map((rec, idx) => {
                      const id =
                        extractSubmissionRecordId(rec, config?.idField, idx) ?? `row-${idx + 1}`
                      const artistLabel =
                        extractSubmissionLabel(rec, subjectNamePaths) ?? labelForId(id)
                      const meta = rec._triage as
                        | {
                            state: string
                            squashedSubmissionIds: string[]
                            flags: string[]
                            notes: string[]
                          }
                        | undefined
                      return (
                        <tr key={id}>
                          <td className={triage.artistCell}>{artistLabel}</td>
                          <td>
                            {meta?.state === "kept"
                              ? `Kept (+${meta.squashedSubmissionIds.length} squashed)`
                              : meta?.state ?? "Clean"}
                          </td>
                          <td>{meta?.flags.length ? meta.flags.join(", ") : "—"}</td>
                          <td>{meta?.notes.length ? meta.notes.join(" · ") : "—"}</td>
                          <td className={triage.mutedIdCell}>{id}</td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          ) : null}

          {resultTab === "dismissed" ? (
            dismissals.length === 0 ? (
              <p className={styles.empty}>No dismissed findings yet.</p>
            ) : (
              <div className={triage.findingList}>
                {dismissals.map((d) => (
                  <div key={d.id} className={triage.findingCard}>
                    <div className={triage.findingTop}>
                      <div>
                        <span className={triage.badgeInfo}>{d.category.replaceAll("_", " ")}</span>
                        <div className={triage.pillGroup} style={{ marginTop: 8 }}>
                          {renderEntryPills(d.submissionIds, `dismissal:${d.id}`)}
                        </div>
                      </div>
                      <button
                        type="button"
                        className={styles.secondary}
                        disabled={busy === `undo:${d.id}`}
                        onClick={() => void handleUndoDismissal(d.id)}
                      >
                        {busy === `undo:${d.id}` ? "Restoring…" : "Undo dismissal"}
                      </button>
                    </div>
                    <p style={{ margin: 0 }} className={styles.secondaryText}>
                      {d.reason ? `Reason: ${d.reason}` : "Dismissed without note"} ·{" "}
                      {new Date(d.createdAt).toLocaleString()}
                    </p>
                  </div>
                ))}
              </div>
            )
          ) : null}

          {resultTab === "raw" ? (
            <div style={{ display: "grid", gap: 10 }}>
              <div>
                <button
                  type="button"
                  className={styles.secondary}
                  onClick={() => {
                    void navigator.clipboard
                      ?.writeText(JSON.stringify(activeResult, null, 2))
                      .then(() => setCopiedJson(true))
                  }}
                >
                  {copiedJson ? "Copied JSON" : "Copy JSON"}
                </button>
              </div>
              <pre className={triage.preJson}>{JSON.stringify(activeResult, null, 2)}</pre>
            </div>
          ) : null}
        </section>
      ) : null}
    </div>
  )
}
