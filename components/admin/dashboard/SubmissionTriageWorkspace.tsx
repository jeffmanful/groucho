"use client"

import Link from "next/link"
import { useState, type ChangeEvent, type CSSProperties } from "react"
import { useEffect } from "react"
import { ArrowLeft } from "lucide-react"
import { projectStatus } from "./OrgOverview"
import { useOrganisationSummary } from "./OrganisationSummaryContext"
import styles from "./dashboard.module.css"
import triage from "./submission-triage.module.css"
import {
  COLORS_SAMPLE_CONTEXT,
  COLORS_SAMPLE_SUBMISSIONS,
} from "@/lib/submission-triage/sample-fixtures"
import {
  TRIAGE_FIELD_ROLES,
  type SubmissionTriageConfig,
  type SubmissionTriageResult,
  type TriageDismissal,
  type TriageFieldMapping,
  type TriageFieldRole,
  type TriageFinding,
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

type ResultTab = "collisions" | "groups" | "possible_spam" | "dismissed" | "raw"

function parseCsvRecords(text: string): Array<Record<string, unknown>> {
  const rows: string[][] = []
  let row: string[] = []
  let cell = ""
  let inQuotes = false

  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (inQuotes) {
      if (ch === '"' && text[i + 1] === '"') {
        cell += '"'
        i += 1
      } else if (ch === '"') {
        inQuotes = false
      } else {
        cell += ch
      }
      continue
    }
    if (ch === '"') {
      inQuotes = true
    } else if (ch === ",") {
      row.push(cell.trim())
      cell = ""
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i += 1
      row.push(cell.trim())
      if (row.some((v) => v.length > 0)) rows.push(row)
      row = []
      cell = ""
    } else {
      cell += ch
    }
  }
  row.push(cell.trim())
  if (row.some((v) => v.length > 0)) rows.push(row)

  if (rows.length < 2) {
    throw new Error("CSV must include a header row and at least one submission row.")
  }
  const headers = rows[0]
  return rows.slice(1).map((values) => {
    const obj: Record<string, unknown> = {}
    headers.forEach((header, idx) => {
      const key = header || `col_${idx + 1}`
      if (values[idx]) obj[key] = values[idx]
    })
    return obj
  })
}

function parseInputText(raw: string): Array<Record<string, unknown>> {
  const trimmed = raw.trim()
  if (!trimmed) throw new Error("Paste or upload submissions first.")
  if (trimmed.startsWith("[") || trimmed.startsWith("{")) {
    const parsed = JSON.parse(trimmed)
    const list = Array.isArray(parsed)
      ? parsed
      : Array.isArray((parsed as { submissions?: unknown }).submissions)
        ? (parsed as { submissions: unknown[] }).submissions
        : null
    if (!list || list.length === 0) {
      throw new Error("JSON must be a non-empty array of submission objects.")
    }
    return list as Array<Record<string, unknown>>
  }
  return parseCsvRecords(trimmed)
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
  const [busy, setBusy] = useState<string | null>(null)
  const [notice, setNotice] = useState<{ error: boolean; text: string } | null>(null)
  const [discoverySummary, setDiscoverySummary] = useState<string | null>(null)
  const [copiedJson, setCopiedJson] = useState(false)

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
          recentRuns: TriageRunSummary[]
        }>(res, "Submission triage state could not be loaded."),
      )
      .then((payload) => {
        if (cancelled) return
        syncFromConfig(payload.config)
        setDismissals(payload.dismissals ?? [])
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

  async function refreshState() {
    const payload = await readJson<{
      config: SubmissionTriageConfig | null
      dismissals: TriageDismissal[]
      recentRuns: TriageRunSummary[]
    }>(await fetch(base, { cache: "no-store" }), "Could not refresh triage state.")
    syncFromConfig(payload.config)
    setDismissals(payload.dismissals ?? [])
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
      const records = parseInputText(submissionsText)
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
      const records = parseInputText(submissionsText)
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

  let parsedCount = 0
  try {
    if (submissionsText.trim()) parsedCount = parseInputText(submissionsText).length
  } catch {
    parsedCount = 0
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
          return (
            <article key={finding.id} className={triage.findingCard}>
              <div className={triage.findingTop}>
                <div>
                  <h3 className={triage.findingTitle}>{finding.title}</h3>
                  <div className={triage.pillGroup} style={{ marginTop: 8 }}>
                    {finding.submissionIds.map((id) => (
                      <span key={id} className={triage.idPill}>
                        {id}
                      </span>
                    ))}
                  </div>
                </div>
                <span className={badgeClass}>{finding.confidence} confidence</span>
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
                <input
                  className={triage.input}
                  style={{ maxWidth: 320 }}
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
                  className={styles.secondary}
                  disabled={busy === `dismiss:${finding.fingerprint}`}
                  onClick={() => void handleDismiss(finding)}
                >
                  {busy === `dismiss:${finding.fingerprint}` ? "Dismissing…" : "Dismiss"}
                </button>
              </div>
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
              Upload JSON / CSV
              <input
                type="file"
                accept=".json,.csv,application/json,text/csv"
                onChange={(e) => void handleFileUpload(e)}
                hidden
              />
            </label>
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
          Submissions JSON array or CSV ({parsedCount ? `${parsedCount} records detected` : "paste or upload records"})
          <textarea
            className={triage.textareaMono}
            placeholder='[{"externalId": "123", "subject": {"name": "..."}, "works": [...]}]'
            value={submissionsText}
            onChange={(e) => setSubmissionsText(e.target.value)}
          />
        </label>

        <div className={triage.rowFlex}>
          {canManage ? (
            <button
              type="button"
              className={styles.secondary}
              disabled={busy !== null || !submissionsText.trim()}
              onClick={() => void runDiscover(false)}
            >
              {busy === "discover" ? "Inspecting shape…" : "Analyze data shape"}
            </button>
          ) : null}
          <button
            type="button"
            className={styles.primary}
            disabled={busy !== null || !submissionsText.trim()}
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
                    disabled={busy !== null || !submissionsText.trim()}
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
                          {d.submissionIds.map((id) => (
                            <span key={id} className={triage.idPill}>
                              {id}
                            </span>
                          ))}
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
