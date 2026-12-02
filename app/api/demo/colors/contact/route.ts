import type { NextRequest } from "next/server"
import { parseApplicantSocialLinks } from "@/lib/applicant-identity"
import { isSameOriginMutation } from "@/lib/platform-admin-access"
import { demoJson } from "@/lib/project-demo-links"
import { authorizeColorsDemo } from "@/lib/shared-colors-demo"
import { supabase } from "@/lib/supabase"

export async function POST(req: NextRequest) {
  if (!isSameOriginMutation(req)) return demoJson({ error: "Invalid request origin." }, 403)
  const raw = await req.text()
  if (raw.length > 20_000) return demoJson({ error: "Social links are too long." }, 413)
  let body
  try { body = JSON.parse(raw) } catch { return demoJson({ error: "Invalid contact details." }, 400) }

  const clientId = typeof body?.sessionId === "string" ? body.sessionId.trim() : ""
  const access = await authorizeColorsDemo(req, "session", clientId)
  if (access instanceof Response) return access

  let socialLinks: string[]
  try { socialLinks = parseApplicantSocialLinks(body?.socialLinks) } catch (error) {
    return demoJson({ error: error instanceof Error ? error.message : "Enter valid social links." }, 400)
  }
  if (!socialLinks.length) return demoJson({ error: "Add a social link or choose Skip." }, 400)

  const projectId = access.project.context.projectId
  const { data: session, error: sessionError } = await supabase.from("sessions")
    .select("id, status, applicant_details")
    .eq("session_id", access.sessionId)
    .eq("project_id", projectId)
    .maybeSingle()
  if (sessionError) return demoJson({ error: "Couldn’t load this demo. Please retry." }, 503)
  if (!session) return demoJson({ error: "Demo session not found." }, 404)
  if (!["completed", "passed", "redirected", "rejected"].includes(session.status)) {
    return demoJson({ error: "Finish the conversation before adding social links." }, 409)
  }

  const { data: opening, error: openingError } = await supabase.from("messages")
    .select("metadata")
    .eq("session_id", session.id)
    .eq("role", "assistant")
    .order("sent_at", { ascending: true })
    .limit(1)
    .maybeSingle()
  if (openingError) return demoJson({ error: "Couldn’t load this demo. Please retry." }, 503)
  if (opening?.metadata?.colors_demo_session !== true) return demoJson({ error: "Demo session not found." }, 404)

  const details = session.applicant_details
  const { data: saved, error } = await supabase.from("sessions")
    // Demo contact is not a live applicant identifier or part of the conversation evidence.
    .update({ applicant_details: { ...details, demoSocialLinks: socialLinks } })
    .eq("id", session.id)
    .eq("project_id", projectId)
    .eq("status", session.status)
    .select("id")
    .maybeSingle()
  if (error || !saved) return demoJson({ error: "Couldn’t save your social links. Please retry." }, 503)
  return demoJson({ saved: true })
}
