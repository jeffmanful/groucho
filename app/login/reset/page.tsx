import { cookies } from "next/headers"
import { safeAuthPath } from "@/lib/auth-redirect"
import { PASSWORD_RECOVERY_COOKIE, verifyPasswordRecoveryToken } from "@/lib/password-recovery"
import { createSupabaseServerClient, isSupabaseServerConfigured } from "@/lib/supabase-server"
import ResetForm from "./reset-form"

export const metadata = { title: "Set a new password · Groucho" }

export default async function ResetPasswordPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string; demo?: string }>
}) {
  const { next, demo } = await searchParams
  let email = ""
  if (isSupabaseServerConfigured()) {
    const client = await createSupabaseServerClient()
    const { data: { user } } = await client.auth.getUser()
    const proof = (await cookies()).get(PASSWORD_RECOVERY_COOKIE)?.value
    if (user?.email && await verifyPasswordRecoveryToken(proof, user.id)) email = user.email
  }
  return <ResetForm email={email} nextPath={safeAuthPath(next)} demoLogin={demo === "colors"} />
}
