"use client"

import { useId, useState } from "react"

export function DemoSocialLinks({ saved, save }: {
  saved: boolean
  save: (links: string[]) => Promise<void>
}) {
  const id = useId()
  const [input, setInput] = useState("")
  const [busy, setBusy] = useState(false)
  const [skipped, setSkipped] = useState(false)
  const [error, setError] = useState("")
  const links = input.split(/\r?\n/).map(line => line.trim()).filter(Boolean)

  if (saved || skipped) return <p role="status" className="text-sm text-white/70">
    {saved ? "Social links saved." : "Done. No social links shared."}
  </p>

  return <form aria-labelledby={`${id}-title`} className="rounded-xl border border-white/15 px-4 py-4" onSubmit={async event => {
    event.preventDefault()
    if (busy || !links.length) return
    setBusy(true)
    setError("")
    try {
      await save(links)
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "Couldn’t save your social links. Please retry.")
    } finally {
      setBusy(false)
    }
  }}>
    <h2 id={`${id}-title`} className="text-balance text-base text-white">Add your socials <span className="text-sm text-white/65">(optional)</span></h2>
    <p id={`${id}-hint`} className="mt-1 text-pretty text-sm text-white/70">Share up to 8 full profile links, one per line, or skip this step.</p>
    <label htmlFor={id} className="sr-only">Social profile links</label>
    <textarea
      id={id}
      aria-describedby={`${id}-hint`}
      value={input}
      onChange={event => { setInput(event.target.value); setError("") }}
      disabled={busy}
      rows={2}
      maxLength={16_391}
      placeholder="https://www.instagram.com/yourname"
      className="mt-3 w-full rounded-lg border border-white/20 bg-black/35 px-3 py-2 text-base text-white placeholder:text-white/45 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
    />
    {error && <p role="alert" className="mt-2 text-sm text-red-200">{error}</p>}
    <div className="mt-2 flex flex-wrap items-center gap-2 text-sm">
      <button type="submit" disabled={busy || !links.length} className="min-h-11 rounded-lg bg-white px-4 text-black transition-[opacity,scale] hover:opacity-90 active:scale-[0.96] disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white">
        {busy ? "Saving…" : "Save links"}
      </button>
      <button type="button" disabled={busy} onClick={() => setSkipped(true)} className="min-h-11 rounded-lg border border-white/20 px-4 text-white transition-[background-color,scale] hover:bg-white/10 active:scale-[0.96] disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white">Skip</button>
    </div>
  </form>
}
