"use client"

import { useParams } from "next/navigation"
import { SubmissionTriageWorkspace } from "@/components/admin/dashboard/SubmissionTriageWorkspace"

export default function ProjectTriagePage() {
  const params = useParams()
  return <SubmissionTriageWorkspace projectId={params.projectId as string} />
}
