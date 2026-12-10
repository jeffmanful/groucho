"use client"

import type { CSSProperties } from "react"

export type TriageOverviewFilter = "all" | "clean" | "flagged" | "hidden"

export type TriageOverviewBarProps = {
  totalSubmissions: number
  collisionCount: number
  groupCount: number
  possibleSpamCount: number
  squashedCount: number
  flaggedCount: number
  visibleCount: number
  filter?: TriageOverviewFilter
  onFilterChange?: (filter: TriageOverviewFilter) => void
  onRunTriage?: () => void
  busy?: boolean
  className?: string
  style?: CSSProperties
}

export function TriageOverviewBar({
  totalSubmissions,
  collisionCount,
  groupCount,
  possibleSpamCount,
  squashedCount,
  flaggedCount,
  visibleCount,
  filter = "all",
  onFilterChange,
  onRunTriage,
  busy = false,
  className,
  style,
}: TriageOverviewBarProps) {
  const activeCount = collisionCount + groupCount + possibleSpamCount

  return (
    <div
      className={className ? `groucho-triage-bar ${className}` : "groucho-triage-bar"}
      style={style}
      role="region"
      aria-label="Submission triage overview"
    >
      <div className="groucho-triage-bar__metrics">
        <span className="groucho-triage-stat">
          <strong>{visibleCount}</strong>
          <span>/ {totalSubmissions} active</span>
        </span>
        {activeCount > 0 ? (
          <span className="groucho-triage-stat groucho-triage-stat--warn">
            <strong>{activeCount}</strong>
            <span>to review</span>
          </span>
        ) : (
          <span className="groucho-triage-stat groucho-triage-stat--ok">
            <strong>0</strong>
            <span>open findings</span>
          </span>
        )}
        {possibleSpamCount > 0 ? (
          <span className="groucho-triage-stat groucho-triage-stat--danger">
            <strong>{possibleSpamCount}</strong>
            <span>possible spam</span>
          </span>
        ) : null}
        {collisionCount > 0 ? (
          <span className="groucho-triage-stat">
            <strong>{collisionCount}</strong>
            <span>collisions</span>
          </span>
        ) : null}
        {groupCount > 0 ? (
          <span className="groucho-triage-stat">
            <strong>{groupCount}</strong>
            <span>groups</span>
          </span>
        ) : null}
        {squashedCount > 0 ? (
          <span className="groucho-triage-stat">
            <strong>{squashedCount}</strong>
            <span>squashed</span>
          </span>
        ) : null}
        {flaggedCount > 0 ? (
          <span className="groucho-triage-stat">
            <strong>{flaggedCount}</strong>
            <span>flagged</span>
          </span>
        ) : null}
      </div>

      <div className="groucho-triage-bar__controls">
        {onFilterChange ? (
          <div className="groucho-triage-filter-group" role="group" aria-label="Filter queue">
            {(
              [
                ["all", `Queue (${visibleCount})`],
                ["flagged", `Flagged (${flaggedCount})`],
                ["clean", "Clean only"],
                ["hidden", `Squashed (${squashedCount})`],
              ] as const
            ).map(([value, label]) => (
              <button
                key={value}
                type="button"
                className={
                  filter === value
                    ? "groucho-triage-chip groucho-triage-chip--active"
                    : "groucho-triage-chip"
                }
                onClick={() => onFilterChange(value)}
              >
                {label}
              </button>
            ))}
          </div>
        ) : null}

        {onRunTriage ? (
          <button
            type="button"
            className="groucho-triage-btn groucho-triage-btn--primary"
            disabled={busy}
            onClick={onRunTriage}
          >
            {busy ? "Analyzing…" : "Run triage"}
          </button>
        ) : null}
      </div>
    </div>
  )
}
