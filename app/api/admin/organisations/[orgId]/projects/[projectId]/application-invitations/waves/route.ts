import { projectRoute } from "@/lib/admin-project-route"
import { invitationCredentials, invitationHash } from "@/lib/application-invitations"
import { planWave, snapshotId } from "@/lib/forum-wave"
import { isSameOriginMutation } from "@/lib/platform-admin-access"
import { supabase } from "@/lib/supabase"

const reply = (status: number, body: object) =>
  Response.json(body, { status, headers: { "Cache-Control": "private, no-store" } })

// This endpoint has no campaign transport. Only explicitly configured testers qualify.
export async function POST(req: Request, { params }: { params: Promise<{ orgId: string; projectId: string }> }) {
  if (!isSameOriginMutation(req)) return reply(403,{error:"Forbidden"})
  const route = await projectRoute(params,"admin")
  if (!route.ok) return route.response
  const { orgId,projectId,actor } = route.value
  const allowed = new Set((process.env.FORUM_TEST_RECIPIENTS ?? "").split(",").map(v => v.trim().toLowerCase()).filter(Boolean))
  const origin = process.env.FORUM_TEST_ORIGIN
  if (projectId !== process.env.FORUM_TEST_PROJECT_ID || !allowed.size || !origin ||
    !URL.canParse(origin) || new URL(origin).origin !== origin || !origin.startsWith("https://"))
    return reply(403,{ error:"Test waves are closed" })

  const body = await req.json().catch(() => null)
  if (typeof body?.wave !== "string" || !/^[a-zA-Z0-9_-]{1,64}$/.test(body.wave) ||
    !Array.isArray(body.recipients) || !body.recipients.length || body.recipients.length > 100)
    return reply(400,{error:"Expected a named test wave with 1–100 recipients"})
  const {counts,recipients} = planWave(body.recipients.map((r: { email?: unknown; audience?: unknown } | null) => ({
    email:r?.email, audience:r?.audience, eligible:true,
  })))
  if (counts.invalid || counts.excluded || recipients.some(r => !allowed.has(r.email)))
    return reply(400,{error:"Check the test recipients and audience assignments"})
  const snapshot = snapshotId(projectId + "/" + origin,body.wave,recipients)
  if (body.snapshot === undefined) return reply(200,{mode:"preview",counts,snapshot})
  if (body.snapshot !== snapshot) return reply(409,{error:"Preview the current wave before issuing"})
  const invitations = recipients.map(recipient => ({...recipient,...invitationCredentials()}))
  const { data,error } = await supabase.rpc("issue_forum_wave", {
    p_org:orgId, p_project:projectId, p_wave:body.wave, p_snapshot:snapshot,
    p_actor:actor.email, p_user:actor.kind === "member" ? actor.userId : null,
    p_rows:invitations.map(({token,expiresAt,...recipient}) => ({
      ...recipient,token_hash:invitationHash(token),expires_at:expiresAt,
    })),
  })
  if (error) return reply(503,{error:"Invitation storage unavailable"})
  if (data === "replay") return reply(200,{mode:"replay",counts,links:[]})
  if (data !== "issued") return reply(409,{error:"Project closed or wave already used for another snapshot"})
  return reply(201,{mode:"issued",counts,links:invitations.map(({token,...recipient}) =>
    ({...recipient,url:origin + "/apply#invite=" + token}))})
}
