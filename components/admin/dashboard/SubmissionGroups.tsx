"use client"

import { useState } from "react"
import styles from "./dashboard.module.css"
import triage from "./submission-triage.module.css"
import css from "./artist-intelligence.module.css"

const categories = { collision: "Possible duplicates", group: "Related entries", possible_spam: "Possible spam" }
const signals: Record<string,string> = {
  shared_strong_id: "Same submitted handle", shared_subject_name: "Same artist name",
  shared_work_url: "Same listening link", shared_submitter: "Same submitter",
  conflicting_identities: "Different handles", rapid_burst: "Rapid submissions",
  mass_shared_value: "Widely shared detail", identical_content: "Identical content",
}
type Category = keyof typeof categories
type Groups = {
  total: number
  affected: number
  counts: Record<Category,number>
  rows: { members: string[]; confidence: string; evidence: string[] }[]
}

export function SubmissionGroups({ endpoint }: { endpoint: string }) {
  const [view,setView] = useState<{ data: Groups; category: Category; page: number }>()
  const [busy,setBusy] = useState(false)
  const [failed,setFailed] = useState(false)
  async function load(category: Category, page: number) {
    setBusy(true)
    setFailed(false)
    try {
      const response = await fetch(endpoint + "?bucket=" + category + "&page=" + page, {cache:"no-store"})
      if (!response.ok) throw Error("Unavailable")
      setView({ data: await response.json(), category, page })
    } catch {
      setView(undefined)
      setFailed(true)
    } finally { setBusy(false) }
  }
  return <details className={triage.questionCard} onToggle={e => {
    if (e.currentTarget.open && !view && !busy) void load("collision",1)
  }}>
    <summary style={{cursor:"pointer"}}>Duplicate, related and possible spam groups</summary>
    {busy && !view && <div className={css.ghost} role="status" aria-label="Reading groups" />}
    {failed && <p role="alert">Groups unavailable. Refresh the project and try again.</p>}
    {view && <div className={css.body} aria-busy={busy}>
      <div>{view.data.total.toLocaleString()} open groups across {view.data.affected.toLocaleString()} submissions. These are leads for review. Repetition alone does not establish spam.</div>
      <div className={triage.rowFlex}>
        {(Object.keys(categories) as Category[]).map(k => <button key={k} type="button" disabled={busy}
          className={k === view.category ? styles.primary : styles.secondary} aria-pressed={k === view.category}
          onClick={() => load(k,1)}>{categories[k]} · {view.data.counts[k]}</button>)}
      </div>
      {!view.data.rows.length && <span>No open groups in this category.</span>}
      {view.data.rows.map(group => <div className={triage.rowFlex} key={group.members.join(",")}>
        <strong>{group.members.length} entries</strong>
        <span className={triage.stepTag}>{group.confidence} confidence</span>
        <span>{group.evidence.map(key => signals[key] ?? key.replaceAll("_"," ")).join(" · ")}</span>
        <span className={css.note}>{group.members.map(id => "#" + id).join(", ")}</span>
      </div>)}
      {view.data.counts[view.category] > 12 && <div className={css.pages}>
        <button type="button" className={styles.secondary} disabled={busy || view.page === 1}
          onClick={() => load(view.category,view.page-1)}>Previous</button>
        <span>Page {view.page} of {Math.ceil(view.data.counts[view.category]/12)}</span>
        <button type="button" className={styles.secondary} disabled={busy || view.page*12 >= view.data.counts[view.category]}
          onClick={() => load(view.category,view.page+1)}>Next</button>
      </div>}
    </div>}
  </details>
}
