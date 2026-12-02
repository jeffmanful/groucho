import { safeAuthPath } from "@/lib/auth-redirect"
import ForgotForm from "./forgot-form"

export const metadata = { title: "Reset your password · Groucho" }

export default async function ForgotPasswordPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; next?: string; demo?: string }>
}) {
  const { error, next, demo } = await searchParams
  return (
    <ForgotForm
      initialError={error === "expired"
        ? "That reset link has expired, was already used, or was opened in a different browser. Request a new one and open it in this browser."
        : ""}
      nextPath={safeAuthPath(next)}
      demoLogin={demo === "colors"}
    />
  )
}
