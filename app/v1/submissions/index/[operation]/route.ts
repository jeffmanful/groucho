import type { NextRequest } from "next/server"
import { authorizeSubmissionsRequest, noStoreJson } from "@/lib/submission-triage/v1-auth"
import { indexCommand, processIndex, validIndexInput } from "@/lib/submission-triage/project-index"

export const maxDuration = 180

export async function POST(req: NextRequest, { params }: { params: Promise<{ operation: string }> }) {
  const auth = await authorizeSubmissionsRequest(req)
  if (!auth.ok) return auth.response
  const { operation } = await params
  const body = await req.json().catch(() => null)
  if (!validIndexInput(operation, body)) return noStoreJson({ error: "Invalid index request" }, { status: 400 })
  try {
    const result = operation === "process"
      ? await processIndex(auth.context, body)
      : await indexCommand(auth.context, operation, body)
    if (result.error) return noStoreJson(result, { status: result.error === "erased" ? 410 : 409 })
    return noStoreJson(result)
  } catch {
    return noStoreJson({ error: "Index unavailable" }, { status: 503 })
  }
}
