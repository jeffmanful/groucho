import { describe, expect, it } from "vitest"
import { parsePastedSubmissions } from "@/lib/submission-triage/parse-input"

describe("parsePastedSubmissions", () => {
  it("parses JSON arrays, wrapper objects, and single JSON objects", () => {
    const arr = parsePastedSubmissions('[{"id":"1","artist":"A"},{"id":"2","artist":"B"}]')
    expect(arr).toEqual({
      ok: true,
      format: "json",
      records: [
        { id: "1", artist: "A" },
        { id: "2", artist: "B" },
      ],
    })

    const wrapped = parsePastedSubmissions('{"submissions":[{"id":"1"}]}')
    expect(wrapped).toEqual({
      ok: true,
      format: "json",
      records: [{ id: "1" }],
    })

    const single = parsePastedSubmissions('{"externalId":"sub-1","name":"Didi B"}')
    expect(single).toEqual({
      ok: true,
      format: "json",
      records: [{ externalId: "sub-1", name: "Didi B" }],
    })
  })

  it("parses NDJSON lines", () => {
    const res = parsePastedSubmissions(
      '{"id":"1","name":"Artist One"}\n{"id":"2","name":"Artist Two"}\n',
    )
    expect(res).toEqual({
      ok: true,
      format: "ndjson",
      records: [
        { id: "1", name: "Artist One" },
        { id: "2", name: "Artist Two" },
      ],
    })
  })

  it("parses CSV with quoted commas and escaped quotes", () => {
    const csv = 'id,artist,note\n"101","Didi, B","Said ""hello"""\n102,Amara,Single\n'
    const res = parsePastedSubmissions(csv)
    expect(res).toEqual({
      ok: true,
      format: "csv",
      records: [
        { id: "101", artist: "Didi, B", note: 'Said "hello"' },
        { id: "102", artist: "Amara", note: "Single" },
      ],
    })
  })

  it("parses spreadsheet-pasted TSV", () => {
    const tsv = "id\tartist\turl\n1\tAmara K\thttps://instagram.com/amarak\n2\tDidi B\thttps://instagram.com/didib\n"
    const res = parsePastedSubmissions(tsv)
    expect(res).toEqual({
      ok: true,
      format: "tsv",
      records: [
        { id: "1", artist: "Amara K", url: "https://instagram.com/amarak" },
        { id: "2", artist: "Didi B", url: "https://instagram.com/didib" },
      ],
    })
  })

  it("returns clear errors for empty, invalid JSON, or header-only CSV", () => {
    expect(parsePastedSubmissions("   ").ok).toBe(false)
    expect(parsePastedSubmissions("[]").ok).toBe(false)
    expect(parsePastedSubmissions("{bad json").ok).toBe(false)
    expect(parsePastedSubmissions("id,artist\n").ok).toBe(false)
  })
})
