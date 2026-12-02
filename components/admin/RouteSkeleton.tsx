"use client"

import { usePathname } from "next/navigation"
import {
  ApplicationSkeleton,
  ApplicationsSectionSkeleton,
  ApplicationsSkeleton,
  ListSkeleton,
  OrganisationsSkeleton,
  PageSkeleton,
  ProjectOverviewSkeleton,
  ShellSkeleton,
} from "@/components/admin/Skeletons"

const organisation = /^\/admin\/organisations\/[^/]+/

/** The ghost of the page being opened, for the part of the frame that is still on its way. */
export function RouteSkeleton({ within }: { within: "workspace" | "organisation" | "applications" }) {
  const pathname = usePathname()
  const rest = pathname.replace(organisation, "")

  if (within === "applications") {
    if (rest === "/applications") return <ApplicationsSkeleton />
    if (/^\/applications\/[^/]+\/[^/]+/.test(rest)) return <ApplicationSkeleton />
    return <ListSkeleton label="Loading" rows={5} />
  }

  const page = !organisation.test(pathname) ? (pathname === "/admin" ? <OrganisationsSkeleton /> : <PageSkeleton />)
    : rest === "" || rest === "/" ? <ProjectOverviewSkeleton />
    : rest.startsWith("/applications") ? <ApplicationsSectionSkeleton />
    : <PageSkeleton />

  // Organisation pages bring their own sidebar, so above that layout the whole frame is still pending.
  return within === "workspace" && organisation.test(pathname) ? <ShellSkeleton>{page}</ShellSkeleton> : page
}
