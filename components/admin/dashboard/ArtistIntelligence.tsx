"use client"

import { SubmissionGroups } from "./SubmissionGroups"
import { useRef, useState } from "react"
import { ArrowRight, ChevronLeft, ChevronRight, RefreshCw } from "lucide-react"
import { buckets, sampleOverview, type Bucket, type Overview } from "@/lib/submission-triage/artist-overview"
import styles from "./dashboard.module.css"
import triage from "./submission-triage.module.css"
import css from "./artist-intelligence.module.css"

const labels = { all: "With evidence", returning: "Returning artists", profiles: "Profile issues", missing: "Missing audio links" }
const actions = {
  verify_artist: "Confirm artist", check_profiles: "Check profiles", find_audio: "Find audio",
  listen_new: "New links", compare_links: "Compare links", listen: "Listen",
}
const links = { manual: "Confirmed", automatic: "Automatic", ambiguous: "Ambiguous", unlinked: "Unlinked" }
const handles = {
  match: "Match", conflict: "Conflict", missing: "Missing", invalid: "Invalid format",
  supplied: "Submitted only", directory_only: "Directory only",
}
const messages = {
  failed: "Index processing failed. Check the sync before reviewing submissions.",
  pending: "New submissions are waiting for the index to update.",
  running: "The index is being rebuilt. Refresh after the sync completes.",
  unavailable: "No current index. Check the field mapping and background sync, or explore the examples.",
}
type View = { data: Overview; sample: boolean; page: number; bucket: Bucket }

export function ArtistIntelligence({ endpoint }: { endpoint: string }) {
  const [view, setView] = useState<View>()
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const [selected, select] = useState(0)
  const sequence = useRef(0)
  const { data, page = 1, bucket = "all", sample = false } = view ?? {}
  const row = data?.state === "ready" ? data.rows[selected] : null
  const item = row?.evidence
  const assessment = row?.assessment

  async function open(examples: boolean, filter: Bucket = "all", next = 1) {
    const ticket = ++sequence.current
    setFailed(false)
    setBusy(!examples)
    try {
      let result: Overview
      if (examples) result = sampleOverview(filter)
      else {
        const response = await fetch(endpoint + "?bucket=" + filter + "&page=" + next, { cache: "no-store" })
        if (!response.ok) throw Error("Overview unavailable")
        result = await response.json()
      }
      if (ticket === sequence.current) {
        select(0)
        setView({ data: result, page: next, sample: examples, bucket: filter })
      }
    } catch {
      if (ticket === sequence.current) {
        setFailed(true)
        setView(undefined)
      }
    } finally {
      if (ticket === sequence.current) setBusy(false)
    }
  }

  return <section className={triage.panel} aria-label="Artist intelligence">
    <div className={triage.panelHeader}>
      <div>
        <h2 className={triage.panelTitle}>Artist intelligence</h2>
        <p className={css.note}>{sample ? "Synthetic examples · COLORS Discovery preset" :
          "Read-only · Review artist history and recommendations here in Groucho."}</p>
      </div>
      <div className={triage.rowFlex}>
        <button type="button" className={styles.secondary} aria-pressed={sample} onClick={() => open(true)}>Explore examples</button>
        <button type="button" className={styles.primary} disabled={busy} onClick={() => open(false)}>
          {view && !sample ? <>Refresh project <RefreshCw size={15}/></> : <>View project <ArrowRight size={15}/></>}
        </button>
      </div>
    </div>
    {failed && <p role="alert">Could not read the project index. Check the deployment and try again.</p>}
    {busy && !view && <div className={css.ghost} role="status" aria-label="Reading project evidence" />}
    {data && data.state !== "ready" && <p role="status">{messages[data.state]}</p>}
    {data?.state === "ready" && <div className={css.body} aria-busy={busy}>
      <div className={triage.rowFlex}>
        <span className={triage.stepTag}>{sample ? "Sample data" : "Published index"}</span>
        <span>{data.active.toLocaleString()} {sample ? "example submissions" : "active submissions"}</span>
        {!sample && data.publishedAt && <span>Indexed {new Date(data.publishedAt).toLocaleString("en-GB")}</span>}
        {!sample && <span>{data.revision ? "Profile revision " + data.revision : "No published profile"}</span>}
      </div>
      {!sample && <SubmissionGroups key={data.publishedAt} endpoint={endpoint} />}
      <div className={css.metrics} aria-label="Filter submissions">
        {buckets.map(key => <button type="button" key={key} aria-pressed={bucket === key}
          onClick={() => open(sample, key)}>
          <span>{labels[key]}</span><strong>{data.counts[key].toLocaleString()}</strong>
          <span className={css.track}><span style={{width: (data.active ? data.counts[key] / data.active * 100 : 0) + "%"}} /></span>
        </button>)}
      </div>
      <small>Counts represent submissions. A submission can appear in more than one filter.</small>
      {!row && <p>{data.counts.all === 0 ? "No artist evidence yet. Check the enrichment sync." : "No entries for this filter or page."}</p>}
      <div className={css.split}>
        <div>
          <div className={css.list}>
            {data.rows.map(({evidence, assessment: result}, i) => <button type="button" key={evidence.id}
              aria-pressed={selected === i} onClick={() => select(i)}>
              <strong>#{evidence.id}</strong>
              <span>{result ? actions[result.action] : links[evidence.link]}</span>
              <ChevronRight aria-hidden size={15}/>
            </button>)}
          </div>
          {(page > 1 || data.counts[bucket] > 12) && <div className={css.pages}>
            <button className={styles.secondary} type="button" aria-label="Previous page" disabled={busy || page === 1}
              onClick={() => open(false, bucket, page - 1)}><ChevronLeft size={15}/></button>
            <span>Page {page} of {Math.max(1, Math.ceil(data.counts[bucket] / 12))}</span>
            <button className={styles.secondary} type="button" aria-label="Next page" disabled={busy || page * 12 >= data.counts[bucket]}
              onClick={() => open(false, bucket, page + 1)}><ChevronRight size={15}/></button>
          </div>}
        </div>
        {item && <article className={css.detail} aria-live="polite">
          <div className={triage.rowFlex}><strong>Submission #{item.id}</strong>
            <span className={triage.stepTag}>{links[item.link]} artist link</span></div>
          {assessment ? <>
            <h3>{assessment.recommendation}</h3>
            <ul>{assessment.reasons.map(reason => <li key={reason.evidenceIds.join()}>{reason.explanation}</li>)}</ul>
          </> : <p>Publish an assessment profile in the triage workspace to see recommendations.</p>}
          <dl>{[
            ["Earlier submissions",item.previousCount], ["Published shows",item.publishedShows],
            ["Listening links",item.workCount], ["Repeated links",item.repeatedCount],
            ["Instagram",handles[item.instagram]], ["YouTube",handles[item.youtube]], ["TikTok",handles[item.tiktok]],
          ].map(([label,value]) => <div key={label}><dt>{label}</dt><dd>{value ?? "Unknown"}</dd></div>)}</dl>
          {!!item.recentIds.length && <p>Recent submissions · {item.recentIds.map(id => "#" + id).join(", ")}</p>}
          {assessment && <details><summary>Assessment evidence</summary>
            <p>{assessment.objective}</p>
            {assessment.reasons.map(r => <p key={r.evidenceIds.join()}>{r.evidenceIds.join(" · ")}</p>)}
          </details>}
        </article>}
      </div>
    </div>}
  </section>
}
