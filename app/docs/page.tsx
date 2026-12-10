import type { Metadata } from "next"
import { ApiDocsPortal } from "@/components/docs/ApiDocsPortal"

export const dynamic = "force-dynamic"

export const metadata: Metadata = {
  title: "Groucho API Documentation",
  description:
    "REST API v1 reference and @groucho-gatekeeper/sdk integration guide for Submission Triage, Conversations, and Applications.",
}

export default function ApiDocsPage() {
  const isPublicDocs =
    process.env.GROUCHO_PUBLIC_DOCS === "true" ||
    process.env.GROUCHO_PUBLIC_DOCS === "1"

  return <ApiDocsPortal isPublicDocs={isPublicDocs} />
}
