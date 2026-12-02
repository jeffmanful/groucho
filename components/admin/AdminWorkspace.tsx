"use client"

import {
  createContext,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from "react"
import { usePathname } from "next/navigation"
import type { AdminOverviewPayload } from "@/lib/admin-overview"

type Workspace = {
  data: AdminOverviewPayload | null
  loading: boolean
  error: string | null
  retry: () => void
}
const Context = createContext<Workspace | null>(null)
export function AdminWorkspaceProvider({ children }: { children: ReactNode }) {
  const pathname = usePathname()
  const view = pathname === "/admin" ? "overview" : "navigation"
  const [overview, setOverview] = useState<AdminOverviewPayload | null>(null)
  const [navigation, setNavigation] = useState<AdminOverviewPayload | null>(null)
  const [settled, setSettled] = useState<{ key: string; error: string | null } | null>(null)
  const [attempt, setAttempt] = useState(0)
  const key = `${view}:${attempt}`
  const data = view === "overview" ? overview : navigation ?? overview
  const loading = settled?.key !== key
  const error = loading ? null : settled.error

  useEffect(() => {
    const controller = new AbortController()
    const url = view === "overview" ? "/api/admin/overview" : "/api/admin/overview?view=navigation"
    fetch(url, { signal: controller.signal, cache: "no-store" })
      .then(async (response) => {
        if (!response.ok)
          throw new Error("The workspace could not be loaded. Try again.")
        const payload = (await response.json()) as AdminOverviewPayload
        if (controller.signal.aborted) return
        if (view === "overview") setOverview(payload)
        setNavigation(payload)
        setSettled({ key, error: null })
      })
      .catch((error) => {
        if (controller.signal.aborted) return
        setSettled({
          key,
          error: error instanceof Error ? error.message : "The workspace could not be loaded.",
        })
      })
    return () => controller.abort()
  }, [view, key])
  return (
    <Context.Provider
      value={{
        data,
        loading,
        error,
        retry: () => {
          setAttempt((n) => n + 1)
        },
      }}
    >
      {children}
    </Context.Provider>
  )
}
export function useAdminWorkspace() {
  const value = useContext(Context)
  if (!value) throw new Error("Admin workspace provider is missing")
  return value
}
