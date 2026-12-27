"use client"

import { useState } from "react"
import { assessArtist, colorsProfile, objectives, type ArtistProfile, type PublishedProfile } from "@/lib/submission-triage/artist-assessment"
import { artistExamples } from "@/lib/submission-triage/artist-examples"
import styles from "./dashboard.module.css"
import triage from "./submission-triage.module.css"

export function ArtistProfilePanel({ endpoint }: { endpoint: string }) {
  const [history, setHistory] = useState<PublishedProfile[]>()
  const [draft, setDraft] = useState<ArtistProfile>(colorsProfile)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const current = history?.[0]
  const baseRevision = current?.revision ?? 0
  const revision = baseRevision + 1

  function restore({ objective, checkProfiles, showContext }: ArtistProfile) {
    setDraft({ objective, checkProfiles, showContext })
  }
  async function request(publish: boolean) {
    setBusy(true)
    setError("")
    try {
      const response = await fetch(endpoint, publish ? {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ profile: draft, baseRevision }),
      } : { cache: "no-store" })
      const data = await response.json()
      if (!response.ok) throw Error(data.error)
      const profiles = publish ? [data, ...(history ?? [])] : data.profiles
      setHistory(profiles)
      restore(profiles[0] ?? colorsProfile)
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load the assessment profile.")
    } finally { setBusy(false) }
  }
  const changed = !current || current.objective !== draft.objective ||
    current.checkProfiles !== draft.checkProfiles || current.showContext !== draft.showContext
  return <section className={triage.panel}>
    <div className={triage.panelHeader}>
      <h2 className={triage.panelTitle}>Artist assessment {current && "· Revision " + current.revision}</h2>
      <button type="button" disabled={busy} onClick={() => request(false)} className={styles.secondary}>
        {history ? "Reload published profile" : "Configure COLORS profile"}
      </button>
    </div>
    {error && <p role="alert">{error}</p>}
    {history && <fieldset disabled={busy} style={{ display: "grid", gap: 14, border: 0, minWidth: 0 }}>
      <p>Confirm uncertain identities first. Missing history stays unknown. Curators judge the music. Audience metrics never affect recommendations.</p>
      <label>Review objective{" "}
        <select value={draft.objective} style={{ maxWidth: "100%" }}
          onChange={e => setDraft({ ...draft, objective: e.target.value as ArtistProfile["objective"] })}>
          {Object.entries(objectives).map(([key, text]) => <option key={key} value={key}>{text}</option>)}
        </select>
      </label>
      <label><input type="checkbox" checked={draft.checkProfiles}
        onChange={e => setDraft({ ...draft, checkProfiles: e.target.checked })} /> Flag conflicting or invalid social handles</label>
      <label><input type="checkbox" checked={draft.showContext}
        onChange={e => setDraft({ ...draft, showContext: e.target.checked })} /> Include published show credits as context</label>
      {history.length > 1 && <label>Restore a revision for preview{" "}
        <select value="" onChange={e => restore(history.find(p => p.revision === Number(e.target.value)) ?? colorsProfile)}>
          <option disabled value="">Choose revision</option>
          {history.map(p => <option key={p.revision} value={p.revision}>Revision {p.revision}</option>)}
        </select>
      </label>}
      <strong>Preview on six synthetic submissions</strong>
      {artistExamples.map(([label, item]) => {
        const before = current && assessArtist(item, current)
        const after = assessArtist(item, { ...draft, revision })
        return <details key={label}>
          <summary>{label} · {after?.recommendation}</summary>
          {before && <p>Published · {before.recommendation} {before.reasons.map(r => r.explanation).join(" ")}</p>}
          <p>Preview · {after?.reasons.map(r => r.explanation).join(" ")}</p>
        </details>
      })}
      <div><button type="button" className={styles.primary} disabled={!changed}
        onClick={() => request(true)}>{changed ? "Publish revision " + revision : "Published"}</button></div>
    </fieldset>}
  </section>
}
