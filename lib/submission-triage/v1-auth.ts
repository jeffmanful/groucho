import { NextRequest, NextResponse } from "next/server"
import { resolveSubmissionsKey, type SubmissionsKeyContext } from "@/lib/api-key-scopes"
import { checkSubmissionsRateLimit } from "@/lib/submission-triage/handlers"

export function noStoreJson(
  body: unknown,
  init?: { status?: number; headers?: Record<string, string> },
): NextResponse {
  return NextResponse.json(body, {
    status: init?.status ?? 200,
    headers: {
      "Cache-Control": "no-store",
      ...init?.headers,
    },
  })
}

export async function authorizeSubmissionsRequest(
  req: NextRequest,
): Promise<
  | { ok: true; context: SubmissionsKeyContext; requestId: string | undefined }
  | { ok: false; response: NextResponse }
> {
  const key = await resolveSubmissionsKey(req.headers.get("authorization"))
  if (!key.ok) {
    return { ok: false, response: noStoreJson({ error: key.error }, { status: key.status }) }
  }

  const rate = checkSubmissionsRateLimit(key.context.apiKeyId)
  if (!rate.ok) {
    return {
      ok: false,
      response: noStoreJson(
        { error: "Rate limit exceeded" },
        {
          status: 429,
          headers: { "Retry-After": String(rate.retryAfterSeconds) },
        },
      ),
    }
  }

  return {
    ok: true,
    context: key.context,
    requestId: req.headers.get("x-request-id") ?? undefined,
  }
}
