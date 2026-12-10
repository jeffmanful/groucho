"use client"

import type { CSSProperties } from "react"
import type {
  TriageFlag,
  TriageSubmissionNote,
  TriageSubmissionStatus,
} from "../../triage.js"

export type TriageRowBadgeProps = {
  state?: "clean" | "kept" | "squashed" | "flagged" | "noted"
  squashedCount?: number
  flags?: readonly TriageFlag[]
  notes?: readonly TriageSubmissionNote[]
  status?: TriageSubmissionStatus | null
  showClean?: boolean
  className?: string
  style?: CSSProperties
}

export function TriageRowBadge({
  state,
  squashedCount,
  flags,
  notes,
  status,
  showClean = false,
  className,
  style,
}: TriageRowBadgeProps) {
  const effectiveState = state ?? status?.state ?? "clean"
  const effectiveSquashed = squashedCount ?? status?.squashedSubmissionIds.length ?? 0
  const effectiveFlags = flags ?? status?.flags ?? []
  const effectiveNotes = notes ?? status?.notes ?? []

  if (
    effectiveState === "clean" &&
    effectiveSquashed === 0 &&
    effectiveFlags.length === 0 &&
    effectiveNotes.length === 0 &&
    !showClean
  ) {
    return null
  }

  return (
    <span
      className={className ? `groucho-triage-row-badges ${className}` : "groucho-triage-row-badges"}
      style={style}
    >
      {effectiveState === "kept" && effectiveSquashed > 0 ? (
        <span className="groucho-triage-badge groucho-triage-badge--ok">
          Kept (+{effectiveSquashed} squashed)
        </span>
      ) : null}

      {effectiveState === "squashed" ? (
        <span className="groucho-triage-badge groucho-triage-badge--low">Squashed</span>
      ) : null}

      {effectiveState === "clean" && showClean ? (
        <span className="groucho-triage-badge groucho-triage-badge--low">Clean</span>
      ) : null}

      {effectiveFlags.map((fl) => (
        <span
          key={fl}
          className={`groucho-triage-badge ${
            fl === "spam" ? "groucho-triage-badge--high" : "groucho-triage-badge--medium"
          }`}
        >
          {fl.replace("_", " ")}
        </span>
      ))}

      {effectiveNotes.length > 0 ? (
        <span
          className="groucho-triage-badge groucho-triage-badge--info"
          title={effectiveNotes.map((n) => n.note).join(" · ")}
        >
          {effectiveNotes.length === 1 ? effectiveNotes[0].note : `${effectiveNotes.length} notes`}
        </span>
      ) : null}
    </span>
  )
}
