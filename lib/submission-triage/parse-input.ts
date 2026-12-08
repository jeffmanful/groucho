export type ParsedInputFormat = "json" | "ndjson" | "csv" | "tsv"

export type ParsePastedResult =
  | {
      ok: true
      records: Array<Record<string, unknown>>
      format: ParsedInputFormat
    }
  | {
      ok: false
      error: string
    }

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value)
}

function parseDelimitedRows(text: string, delimiter: "," | "\t"): string[][] {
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

    if (ch === '"' && cell.length === 0) {
      inQuotes = true
    } else if (ch === delimiter) {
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
  return rows
}

function tryParseJsonOrNdjson(trimmed: string): ParsePastedResult | null {
  if (!trimmed.startsWith("[") && !trimmed.startsWith("{")) {
    return null
  }

  // First try standard JSON (array, wrapper object, or single submission object).
  try {
    const parsed = JSON.parse(trimmed)
    if (Array.isArray(parsed)) {
      if (parsed.length === 0) {
        return { ok: false, error: "JSON array is empty. Paste at least one submission object." }
      }
      if (!parsed.every(isPlainRecord)) {
        return { ok: false, error: "Every item in the JSON array must be an object." }
      }
      return { ok: true, records: parsed, format: "json" }
    }

    if (isPlainRecord(parsed)) {
      for (const wrapperKey of ["submissions", "data", "items"] as const) {
        const candidate = parsed[wrapperKey]
        if (candidate !== undefined) {
          if (!Array.isArray(candidate) || candidate.length === 0) {
            return {
              ok: false,
              error: `JSON "${wrapperKey}" must be a non-empty array of submission objects.`,
            }
          }
          if (!candidate.every(isPlainRecord)) {
            return {
              ok: false,
              error: `Every item in "${wrapperKey}" must be a JSON object.`,
            }
          }
          return { ok: true, records: candidate, format: "json" }
        }
      }
      return { ok: true, records: [parsed], format: "json" }
    }

    return { ok: false, error: "JSON must be an object or an array of submission objects." }
  } catch {
    // Fall through to check NDJSON (one JSON object per non-empty line).
  }

  const lines = trimmed
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)

  if (lines.length > 1 && lines.every((line) => line.startsWith("{"))) {
    const records: Array<Record<string, unknown>> = []
    for (let i = 0; i < lines.length; i++) {
      try {
        const parsedLine = JSON.parse(lines[i])
        if (!isPlainRecord(parsedLine)) {
          return { ok: false, error: `Line ${i + 1} in NDJSON must be a JSON object.` }
        }
        records.push(parsedLine)
      } catch (err) {
        return {
          ok: false,
          error: `Invalid JSON on line ${i + 1}: ${err instanceof Error ? err.message : "parse error"}`,
        }
      }
    }
    return { ok: true, records, format: "ndjson" }
  }

  return { ok: false, error: "Invalid JSON. Check for trailing commas or unclosed quotes/brackets." }
}

function detectDelimiter(trimmed: string): "," | "\t" {
  const firstLine = trimmed.split(/\r?\n/, 1)[0] ?? ""
  const tabCount = (firstLine.match(/\t/g) ?? []).length
  const commaCount = (firstLine.match(/,/g) ?? []).length
  return tabCount > 0 && tabCount >= commaCount ? "\t" : ","
}

/**
 * Parses pasted submission data from JSON arrays, wrapper objects, single objects,
 * NDJSON lines, CSV, or spreadsheet-pasted TSV.
 */
export function parsePastedSubmissions(raw: string): ParsePastedResult {
  const trimmed = raw.trim()
  if (!trimmed) {
    return { ok: false, error: "Paste or upload submission data first." }
  }

  const jsonResult = tryParseJsonOrNdjson(trimmed)
  if (jsonResult) return jsonResult

  const delimiter = detectDelimiter(trimmed)
  const format: ParsedInputFormat = delimiter === "\t" ? "tsv" : "csv"
  const rows = parseDelimitedRows(trimmed, delimiter)

  if (rows.length < 2) {
    return {
      ok: false,
      error: `${format.toUpperCase()} must include a header row and at least one submission row.`,
    }
  }

  const headers = rows[0]
  if (headers.every((h) => !h)) {
    return { ok: false, error: `${format.toUpperCase()} header row is empty.` }
  }

  const records = rows.slice(1).map((values) => {
    const obj: Record<string, unknown> = {}
    headers.forEach((header, idx) => {
      const key = header || `col_${idx + 1}`
      if (values[idx] !== undefined && values[idx] !== "") {
        obj[key] = values[idx]
      }
    })
    return obj
  })

  const nonEmpty = records.filter((rec) => Object.keys(rec).length > 0)
  if (nonEmpty.length === 0) {
    return { ok: false, error: `${format.toUpperCase()} contains no non-empty submission rows.` }
  }

  return { ok: true, records: nonEmpty, format }
}
