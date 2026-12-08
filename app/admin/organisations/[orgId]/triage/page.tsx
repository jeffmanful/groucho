"use client"

import { useOrganisationProject } from "@/components/admin/dashboard/OrganisationProjectContext"
import { SubmissionTriageWorkspace } from "@/components/admin/dashboard/SubmissionTriageWorkspace"

export default function TriagePage() {
  const { project } = useOrganisationProject()
  return project ? <SubmissionTriageWorkspace key={project.id} projectId={project.id} /> : null
}
