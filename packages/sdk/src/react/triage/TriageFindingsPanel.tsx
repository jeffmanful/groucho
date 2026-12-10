"use client"

import { useMemo, useState, type CSSProperties } from "react"
import type {
  TriageFinding,
  TriageFlag,
  TriageSubmissionStatus,
} from "../../triage.js"

const FLAG_LABELS: Record<TriageFlag, string> = {
  spam: "Spam",
  suspicious: "Suspicious",
  duplicate: "Duplicate",
  needs_review: "Needs review",
}

function labelForFindingId(
  id: string,
  finding: TriageFinding,
  submissionLabels?: Record<string, string>,
): string {
  const fromFinding = finding.submissions?.find((s) => s.id === id)?.label
  if (fromFinding) return fromFinding
  return submissionLabels?.[id] ?? id
}

function pickDefaultPrimaryId(
  finding: TriageFinding,
  submissionStatuses?: Record<string, TriageSubmissionStatus>,
  submissionLabels?: Record<string, string>,
): string {
  const existingKept = finding.submissionIds.find((id) => submissionStatuses?.[id]?.state === "kept")
  if (existingKept) return existingKept

  const counts = new Map<string, number>()
  for (const id of finding.submissionIds) {
    const lbl = labelForFindingId(id, finding, submissionLabels)
    counts.set(lbl, (counts.get(lbl) ?? 0) + 1)
  }
  let topLabel = ""
  let topCount = 0
  for (const [lbl, count] of counts.entries()) {
    if (count > topCount) {
      topCount = count
      topLabel = lbl
    }
  }
  return (
    finding.submissionIds.find((id) => labelForFindingId(id, finding, submissionLabels) === topLabel) ??
    finding.submissionIds[0] ??
    ""
  )
}

export type TriageFindingCardProps = {
  finding: TriageFinding
  submissionLabels?: Record<string, string>
  submissionStatuses?: Record<string, TriageSubmissionStatus>
  busy?: boolean
  onSquash?: (input: {
    finding: TriageFinding
    primarySubmissionId: string
    targetSubmissionIds: string[]
    flag?: TriageFlag | null
    note?: string | null
  }) => Promise<unknown> | void
  onFlag?: (input: {
    finding: TriageFinding
    targetSubmissionIds: string[]
    flag: TriageFlag
    note?: string | null
  }) => Promise<unknown> | void
  onAddNote?: (input: {
    finding: TriageFinding
    targetSubmissionIds: string[]
    note: string
  }) => Promise<unknown> | void
  onDismiss?: (finding: TriageFinding, reason?: string) => Promise<unknown> | void
  className?: string
  style?: CSSProperties
}

export function TriageFindingCard({
  finding,
  submissionLabels,
  submissionStatuses,
  busy = false,
  onSquash,
  onFlag,
  onAddNote,
  onDismiss,
  className,
  style,
}: TriageFindingCardProps) {
  const [expandedPills, setExpandedPills] = useState(false)
  const [drawer, setDrawer] = useState<"squash" | "flag" | null>(null)
  const [primaryId, setPrimaryId] = useState(() =>
    pickDefaultPrimaryId(finding, submissionStatuses, submissionLabels),
  )
  const [selectedIds, setSelectedIds] = useState<string[]>(() => [...finding.submissionIds])
  const [flagValue, setFlagValue] = useState<TriageFlag | "">(() =>
    finding.category === "possible_spam"
      ? "spam"
      : finding.category === "collision"
        ? "duplicate"
        : "needs_review",
  )
  const [note, setNote] = useState("")

  const defaultPrimary = useMemo(
    () => pickDefaultPrimaryId(finding, submissionStatuses, submissionLabels),
    [finding, submissionStatuses, submissionLabels],
  )
  const defaultPrimaryLabel = labelForFindingId(defaultPrimary, finding, submissionLabels)

  const groupedPills = useMemo(() => {
    const groups = new Map<string, { label: string; ids: string[] }>()
    for (const id of finding.submissionIds) {
      const label = labelForFindingId(id, finding, submissionLabels)
      const existing = groups.get(label)
      if (existing) existing.ids.push(id)
      else groups.set(label, { label, ids: [id] })
    }
    return [...groups.values()]
  }, [finding, submissionLabels])

  const quickSquashFlag: TriageFlag | null =
    finding.category === "possible_spam"
      ? "spam"
      : finding.category === "collision"
        ? "duplicate"
        : null

  return (
    <article
      className={className ? `groucho-triage-card ${className}` : "groucho-triage-card"}
      style={style}
    >
      <div className="groucho-triage-card__head">
        <div>
          <h4 className="groucho-triage-card__title">{finding.title}</h4>
          <div className="groucho-triage-pills">
            {finding.submissionIds.length > 6 && !expandedPills ? (
              <>
                {groupedPills.map((g) =>
                  g.ids.length === 1 ? (
                    <span key={g.ids[0]} className="groucho-triage-pill" title={`ID: ${g.ids[0]}`}>
                      <span>{g.label}</span>
                      {g.label !== g.ids[0] ? (
                        <span className="groucho-triage-pill__id">#{g.ids[0]}</span>
                      ) : null}
                    </span>
                  ) : (
                    <span
                      key={g.label}
                      className="groucho-triage-pill"
                      title={`IDs: ${g.ids.join(", ")}`}
                    >
                      <span>{g.label}</span>
                      <span className="groucho-triage-pill__id">×{g.ids.length}</span>
                    </span>
                  ),
                )}
                <button
                  type="button"
                  className="groucho-triage-expand"
                  onClick={() => setExpandedPills(true)}
                >
                  Show all {finding.submissionIds.length}
                </button>
              </>
            ) : (
              <>
                {finding.submissionIds.map((id) => {
                  const lbl = labelForFindingId(id, finding, submissionLabels)
                  return (
                    <span key={id} className="groucho-triage-pill" title={`ID: ${id}`}>
                      <span>{lbl}</span>
                      {lbl !== id ? <span className="groucho-triage-pill__id">#{id}</span> : null}
                    </span>
                  )
                })}
                {finding.submissionIds.length > 6 ? (
                  <button
                    type="button"
                    className="groucho-triage-expand"
                    onClick={() => setExpandedPills(false)}
                  >
                    Group by artist
                  </button>
                ) : null}
              </>
            )}
          </div>
        </div>

        <span
          className={`groucho-triage-badge groucho-triage-badge--${finding.confidence}`}
        >
          {finding.confidence}
        </span>
      </div>

      <p className="groucho-triage-card__reason">{finding.reasoning}</p>

      <div className="groucho-triage-card__actions">
        {onSquash && finding.submissionIds.length >= 2 ? (
          <>
            <button
              type="button"
              className="groucho-triage-btn groucho-triage-btn--primary"
              disabled={busy}
              onClick={() =>
                void onSquash({
                  finding,
                  primarySubmissionId: defaultPrimary,
                  targetSubmissionIds: finding.submissionIds,
                  flag: quickSquashFlag,
                })
              }
            >
              Squash {finding.submissionIds.length} into {defaultPrimaryLabel}
            </button>
            <button
              type="button"
              className="groucho-triage-btn"
              disabled={busy}
              onClick={() => {
                setPrimaryId(defaultPrimary)
                setSelectedIds([...finding.submissionIds])
                setFlagValue(quickSquashFlag ?? "")
                setDrawer(drawer === "squash" ? null : "squash")
              }}
            >
              {drawer === "squash" ? "Close" : "Choose primary…"}
            </button>
          </>
        ) : null}

        {onFlag || onAddNote ? (
          <button
            type="button"
            className="groucho-triage-btn"
            disabled={busy}
            onClick={() => setDrawer(drawer === "flag" ? null : "flag")}
          >
            Flag / note
          </button>
        ) : null}

        {onDismiss ? (
          <button
            type="button"
            className="groucho-triage-btn"
            disabled={busy}
            onClick={() => void onDismiss(finding)}
          >
            Dismiss
          </button>
        ) : null}
      </div>

      {drawer === "squash" && onSquash ? (
        <div className="groucho-triage-drawer">
          <div className="groucho-triage-drawer__row">
            <label className="groucho-triage-field">
              <span>Primary entry to keep</span>
              <select
                value={primaryId}
                onChange={(e) => setPrimaryId(e.target.value)}
              >
                {selectedIds.map((id) => {
                  const lbl = labelForFindingId(id, finding, submissionLabels)
                  return (
                    <option key={id} value={id}>
                      {lbl !== id ? `${lbl} (#${id})` : `#${id}`}
                    </option>
                  )
                })}
              </select>
            </label>
            <label className="groucho-triage-field">
              <span>Flag</span>
              <select
                value={flagValue}
                onChange={(e) => setFlagValue(e.target.value as TriageFlag | "")}
              >
                <option value="">No flag</option>
                {(Object.keys(FLAG_LABELS) as TriageFlag[]).map((f) => (
                  <option key={f} value={f}>
                    {FLAG_LABELS[f]}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <label className="groucho-triage-field">
            <span>Curator note</span>
            <input
              type="text"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Optional note for curators"
            />
          </label>
          <div className="groucho-triage-card__actions">
            <button
              type="button"
              className="groucho-triage-btn groucho-triage-btn--primary"
              disabled={busy || selectedIds.length < 2}
              onClick={() => {
                void onSquash({
                  finding,
                  primarySubmissionId: primaryId,
                  targetSubmissionIds: selectedIds,
                  flag: flagValue || null,
                  note: note.trim() || null,
                })
                setDrawer(null)
              }}
            >
              Confirm squash into {labelForFindingId(primaryId, finding, submissionLabels)}
            </button>
          </div>
        </div>
      ) : null}

      {drawer === "flag" && (onFlag || onAddNote) ? (
        <div className="groucho-triage-drawer">
          <div className="groucho-triage-drawer__row">
            {onFlag ? (
              <label className="groucho-triage-field">
                <span>Flag</span>
                <select
                  value={flagValue}
                  onChange={(e) => setFlagValue(e.target.value as TriageFlag | "")}
                >
                  <option value="">Note only</option>
                  {(Object.keys(FLAG_LABELS) as TriageFlag[]).map((f) => (
                    <option key={f} value={f}>
                      {FLAG_LABELS[f]}
                    </option>
                  ))}
                </select>
              </label>
            ) : null}
            <label className="groucho-triage-field">
              <span>Curator note</span>
              <input
                type="text"
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="Reason or note"
              />
            </label>
          </div>
          <div className="groucho-triage-card__actions">
            <button
              type="button"
              className="groucho-triage-btn groucho-triage-btn--primary"
              disabled={busy || (!flagValue && !note.trim())}
              onClick={() => {
                if (flagValue && onFlag) {
                  void onFlag({
                    finding,
                    targetSubmissionIds: selectedIds,
                    flag: flagValue,
                    note: note.trim() || null,
                  })
                } else if (note.trim() && onAddNote) {
                  void onAddNote({
                    finding,
                    targetSubmissionIds: selectedIds,
                    note: note.trim(),
                  })
                }
                setDrawer(null)
              }}
            >
              Save
            </button>
          </div>
        </div>
      ) : null}
    </article>
  )
}

export type TriageFindingsPanelProps = {
  collisions: TriageFinding[]
  groups: TriageFinding[]
  possibleSpam: TriageFinding[]
  submissionLabels?: Record<string, string>
  submissionStatuses?: Record<string, TriageSubmissionStatus>
  busy?: boolean
  onSquash?: TriageFindingCardProps["onSquash"]
  onFlag?: TriageFindingCardProps["onFlag"]
  onAddNote?: TriageFindingCardProps["onAddNote"]
  onDismiss?: TriageFindingCardProps["onDismiss"]
  className?: string
  style?: CSSProperties
}

export function TriageFindingsPanel({
  collisions,
  groups,
  possibleSpam,
  submissionLabels,
  submissionStatuses,
  busy = false,
  onSquash,
  onFlag,
  onAddNote,
  onDismiss,
  className,
  style,
}: TriageFindingsPanelProps) {
  const [tab, setTab] = useState<"possible_spam" | "collisions" | "groups">(() =>
    possibleSpam.length > 0 ? "possible_spam" : collisions.length > 0 ? "collisions" : "groups",
  )

  const items =
    tab === "possible_spam" ? possibleSpam : tab === "collisions" ? collisions : groups

  return (
    <section
      className={className ? `groucho-triage-panel ${className}` : "groucho-triage-panel"}
      style={style}
    >
      <nav className="groucho-triage-tabs" aria-label="Triage finding categories">
        <button
          type="button"
          className={
            tab === "possible_spam"
              ? "groucho-triage-tab groucho-triage-tab--active"
              : "groucho-triage-tab"
          }
          onClick={() => setTab("possible_spam")}
        >
          Possible spam ({possibleSpam.length})
        </button>
        <button
          type="button"
          className={
            tab === "collisions"
              ? "groucho-triage-tab groucho-triage-tab--active"
              : "groucho-triage-tab"
          }
          onClick={() => setTab("collisions")}
        >
          Collisions ({collisions.length})
        </button>
        <button
          type="button"
          className={
            tab === "groups"
              ? "groucho-triage-tab groucho-triage-tab--active"
              : "groucho-triage-tab"
          }
          onClick={() => setTab("groups")}
        >
          Related groups ({groups.length})
        </button>
      </nav>

      {items.length === 0 ? (
        <p className="groucho-triage-empty">No open findings in this category.</p>
      ) : (
        <div className="groucho-triage-list">
          {items.map((finding) => (
            <TriageFindingCard
              key={finding.id}
              finding={finding}
              submissionLabels={submissionLabels}
              submissionStatuses={submissionStatuses}
              busy={busy}
              onSquash={onSquash}
              onFlag={onFlag}
              onAddNote={onAddNote}
              onDismiss={onDismiss}
            />
          ))}
        </div>
      )}
    </section>
  )
}
