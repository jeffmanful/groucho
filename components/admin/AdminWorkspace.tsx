"use client"

import { createContext, useContext, useTransition, type ReactNode } from "react"
import { useRouter } from "next/navigation"
import type { AdminOverviewPayload } from "@/lib/admin-overview"

type Workspace = {
  data: AdminOverviewPayload | null
  loading: boolean
  error: string | null
  retry: () => void
}

const Context = createContext<Workspace | null>(null)

export function AdminWorkspaceProvider({ children, data, error }: {
  children: ReactNode
  data: AdminOverviewPayload | null
  error: string | null
}) {
  const router = useRouter()
  const [loading, startTransition] = useTransition()

  return (
    <Context.Provider value={{ data, error, loading, retry: () => startTransition(() => router.refresh()) }}>
      {children}
    </Context.Provider>
  )
}

export function useAdminWorkspace() {
  const value = useContext(Context)
  if (!value) throw new Error("Admin workspace provider is missing")
  return value
}
