"use client"

import Link from "next/link"
import { useEffect, useMemo, useRef, useState } from "react"
import {
  ArrowLeft,
  Check,
  Copy,
  Download,
  Lock,
  Menu,
  Search,
  ShieldCheck,
  Sparkles,
  X,
} from "lucide-react"
import { ThemeToggle, useThemePreference } from "@/components/admin/ThemeToggle"
import {
  API_ENDPOINTS,
  API_GROUPS,
  ERROR_CODES_DOCS,
  FIELD_ROLE_DOCS,
  SDK_SNIPPETS,
  type ApiEndpointDoc,
  type HttpMethod,
} from "@/lib/docs/api-reference"
import { ColorsVisualGuides } from "./ColorsVisualGuides"
import docs from "./api-docs.module.css"

type CodeTab = "curl" | "sdk" | "response"
type SdkSnippetKey = keyof typeof SDK_SNIPPETS

function methodClass(method: HttpMethod): string {
  switch (method) {
    case "GET":
      return docs.methodGET
    case "POST":
      return docs.methodPOST
    case "PUT":
    case "PATCH":
      return docs.methodPUT
    case "DELETE":
      return docs.methodDELETE
  }
}

function buildCurlCommand(endpoint: ApiEndpointDoc, baseUrl: string): string {
  const cleanBase = (baseUrl.trim() || "https://groucho.example.com").replace(/\/$/, "")
  const samplePath = endpoint.path
    .replace("{sessionId}", "550e8400-e29b-41d4-a716-446655440000")
    .replace("{actionId}", "a1b2c3d4-0001-4000-8000-000000000001")
    .replace("{dismissalId}", "d1000000-0000-4000-8000-000000000001")
    .replace("{cohortId}", "c1000000-0000-4000-8000-000000000001")

  const lines = [
    `curl -X ${endpoint.method} "${cleanBase}${samplePath}" \\`,
    `  -H "Authorization: Bearer gk_test_${endpoint.scope}_example" \\`,
  ]
  if (endpoint.requestExample) {
    lines[lines.length - 1] += ""
    lines.push(`  -H "Content-Type: application/json" \\`)
    lines.push(`  -d '${endpoint.requestExample}'`)
  } else {
    lines[lines.length - 1] = lines[lines.length - 1].replace(/ \\$/, "")
  }
  return lines.join("\n")
}

function CodeBlock({
  tabs,
  defaultTab,
  copyKeyPrefix,
  copiedKey,
  onCopy,
}: {
  tabs: Array<{ id: string; label: string; content: string }>
  defaultTab?: string
  copyKeyPrefix: string
  copiedKey: string | null
  onCopy: (key: string, text: string) => void
}) {
  const [active, setActive] = useState(defaultTab ?? tabs[0]?.id ?? "")
  const current = tabs.find((t) => t.id === active) ?? tabs[0]
  const thisCopyKey = `${copyKeyPrefix}:${current?.id ?? "code"}`
  const isCopied = copiedKey === thisCopyKey

  return (
    <div className={docs.codeCard}>
      <div className={docs.codeTabs}>
        <div className={docs.tabGroup} role="tablist">
          {tabs.map((tab) => (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={current?.id === tab.id}
              className={current?.id === tab.id ? docs.codeTabActive : docs.codeTab}
              onClick={() => setActive(tab.id)}
            >
              {tab.label}
            </button>
          ))}
        </div>
        {current ? (
          <button
            type="button"
            className={docs.copyBtn}
            onClick={() => onCopy(thisCopyKey, current.content)}
          >
            {isCopied ? (
              <>
                <Check size={13} strokeWidth={2} aria-hidden="true" />
                Copied
              </>
            ) : (
              <>
                <Copy size={13} strokeWidth={1.75} aria-hidden="true" />
                Copy
              </>
            )}
          </button>
        ) : null}
      </div>
      <pre className={docs.pre}>
        <code>{current?.content ?? ""}</code>
      </pre>
    </div>
  )
}

export function ApiDocsPortal({ isPublicDocs }: { isPublicDocs: boolean }) {
  const theme = useThemePreference()
  const searchInputRef = useRef<HTMLInputElement>(null)
  const [query, setQuery] = useState("")
  const [baseUrl, setBaseUrl] = useState("https://groucho.example.com")
  const [mobileNavOpen, setMobileNavOpen] = useState(false)
  const [copiedKey, setCopiedKey] = useState<string | null>(null)
  const [sdkTab, setSdkTab] = useState<SdkSnippetKey>("relay")

  useEffect(() => {
    document.documentElement.dataset.theme = theme.resolved
  }, [theme.resolved])

  useEffect(() => {
    if (typeof window !== "undefined" && window.location?.origin) {
      // Populate baseUrl with current deployment origin after hydration.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setBaseUrl(window.location.origin)
    }
  }, [])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null
      const inInput =
        target?.tagName === "INPUT" ||
        target?.tagName === "TEXTAREA" ||
        target?.isContentEditable
      if (
        (event.key === "k" && (event.metaKey || event.ctrlKey)) ||
        (event.key === "/" && !inInput)
      ) {
        event.preventDefault()
        searchInputRef.current?.focus()
      } else if (event.key === "Escape") {
        setMobileNavOpen(false)
      }
    }
    window.addEventListener("keydown", onKeyDown)
    return () => window.removeEventListener("keydown", onKeyDown)
  }, [])

  const normalizedQuery = query.trim().toLowerCase()

  const filteredEndpoints = useMemo(() => {
    if (!normalizedQuery) return API_ENDPOINTS
    return API_ENDPOINTS.filter(
      (ep) =>
        ep.path.toLowerCase().includes(normalizedQuery) ||
        ep.summary.toLowerCase().includes(normalizedQuery) ||
        ep.description.toLowerCase().includes(normalizedQuery) ||
        ep.scope.toLowerCase().includes(normalizedQuery) ||
        ep.method.toLowerCase().includes(normalizedQuery),
    )
  }, [normalizedQuery])

  const endpointsByGroup = useMemo(() => {
    const map = new Map<ApiEndpointDoc["group"], ApiEndpointDoc[]>()
    for (const group of API_GROUPS) {
      map.set(
        group.id,
        filteredEndpoints.filter((ep) => ep.group === group.id),
      )
    }
    return map
  }, [filteredEndpoints])

  function handleCopy(key: string, text: string) {
    void navigator.clipboard?.writeText(text).then(() => {
      setCopiedKey(key)
      setTimeout(() => {
        setCopiedKey((current) => (current === key ? null : current))
      }, 1600)
    })
  }

  return (
    <div className={docs.page}>
      <header className={docs.header}>
        <div className={docs.headerInner}>
          <div className={docs.brandRow}>
            <button
              type="button"
              className={docs.mobileNavBtn}
              aria-label="Open documentation navigation"
              onClick={() => setMobileNavOpen((prev) => !prev)}
            >
              {mobileNavOpen ? (
                <X size={16} strokeWidth={1.75} aria-hidden="true" />
              ) : (
                <Menu size={16} strokeWidth={1.75} aria-hidden="true" />
              )}
            </button>
            <Link href="/docs" className={docs.brand}>
              groucho<span className={docs.brandDot}>.</span>
            </Link>
            <span className={docs.versionPill}>API v1</span>
            <span
              className={docs.visibilityPill}
              title={
                isPublicDocs
                  ? "Public access enabled via GROUCHO_PUBLIC_DOCS"
                  : "Currently behind admin authentication; set GROUCHO_PUBLIC_DOCS=true to make public"
              }
            >
              {isPublicDocs ? "Public" : "Private preview"}
            </span>
          </div>

          <div className={docs.headerActions}>
            <div className={docs.searchWrap}>
              <Search size={14} strokeWidth={1.75} className={docs.searchIcon} aria-hidden="true" />
              <input
                ref={searchInputRef}
                type="search"
                className={docs.searchInput}
                aria-label="Search endpoints"
                placeholder="Search endpoints…"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
              <span className={docs.searchHint} aria-hidden="true">
                /
              </span>
            </div>

            <a
              href="/api/openapi"
              download="groucho-openapi.yaml"
              className={docs.headerBtn}
            >
              <Download size={14} strokeWidth={1.75} aria-hidden="true" />
              OpenAPI YAML
            </a>

            <ThemeToggle preference={theme.preference} onChange={theme.setPreference} />

            <Link href="/admin" className={docs.headerBtn}>
              <ArrowLeft size={14} strokeWidth={1.75} aria-hidden="true" />
              Dashboard
            </Link>
          </div>
        </div>
      </header>

      {mobileNavOpen ? (
        <button
          type="button"
          className={docs.backdrop}
          aria-label="Close navigation overlay"
          onClick={() => setMobileNavOpen(false)}
        />
      ) : null}

      <div className={docs.shell}>
        <aside
          className={mobileNavOpen ? `${docs.sidebar} ${docs.sidebarOpen}` : docs.sidebar}
          aria-label="Documentation navigation"
        >
          <div>
            <p className={docs.navSectionTitle}>Guides</p>
            <ul className={docs.navList}>
              {[
                ["#overview", "Overview"],
                ["#visual-guides", "COLORS visual guides"],
                ["#auth", "Authentication & scopes"],
                ["#privacy", "Zero-PII privacy model"],
                ["#sdk", "@groucho-gatekeeper/sdk"],
                ["#field-roles", "Triage field roles"],
                ["#errors", "Errors & rate limits"],
              ].map(([href, label]) => (
                <li key={href}>
                  <a
                    href={href}
                    className={docs.navLink}
                    onClick={() => setMobileNavOpen(false)}
                  >
                    {label}
                  </a>
                </li>
              ))}
            </ul>
          </div>

          {API_GROUPS.map((group) => {
            const list = endpointsByGroup.get(group.id) ?? []
            if (list.length === 0 && normalizedQuery) return null
            return (
              <div key={group.id}>
                <p className={docs.navSectionTitle}>{group.title}</p>
                <ul className={docs.navList}>
                  {list.map((ep) => (
                    <li key={ep.id}>
                      <a
                        href={`#${ep.id}`}
                        className={docs.navLink}
                        onClick={() => setMobileNavOpen(false)}
                      >
                        <span
                          className={`${docs.methodBadgeCompact} ${methodClass(ep.method)}`}
                        >
                          {ep.method}
                        </span>
                        <span className={docs.navLinkPath}>{ep.summary}</span>
                      </a>
                    </li>
                  ))}
                </ul>
              </div>
            )
          })}
        </aside>

        <main className={docs.main}>
          {/* Overview */}
          <section id="overview" className={docs.hero}>
            <div className={docs.endpointTop}>
              <span className={docs.scopePill}>REST + TypeScript SDK</span>
              <span className={docs.versionPill}>
                {filteredEndpoints.length} / {API_ENDPOINTS.length} endpoints
              </span>
            </div>
            <h1 className={docs.heroTitle}>Groucho API Documentation</h1>
            <p className={docs.heroCopy}>
              Integrate Groucho&apos;s hybrid submission triage (duplicate/spam unification,
              curator squash &amp; flag workflows, and cleaned queue projections), interactive
              gatekeeper conversations, and application review cohorts.
            </p>

            <div className={docs.baseUrlBar}>
              <span className={docs.baseUrlLabel}>Base URL</span>
              <input
                type="url"
                className={docs.baseUrlInput}
                aria-label="API Base URL for curl snippets"
                value={baseUrl}
                onChange={(e) => setBaseUrl(e.target.value)}
              />
              {typeof window !== "undefined" ? (
                <button
                  type="button"
                  className={docs.headerBtn}
                  onClick={() => setBaseUrl(window.location.origin)}
                >
                  Use current origin
                </button>
              ) : null}
            </div>
          </section>

          <ColorsVisualGuides />

          {/* Authentication & Scopes */}
          <section id="auth" className={docs.section}>
            <div className={docs.sectionHead}>
              <h2 className={docs.sectionTitle}>Authentication &amp; scoped API keys</h2>
              <p className={docs.sectionLead}>
                Authenticate every <code>/v1/*</code> request with a project API key in the{" "}
                <code>Authorization: Bearer &lt;key&gt;</code> header. Keys are strictly scoped so
                client relays and admin triage tools remain isolated.
              </p>
            </div>
            <div className={docs.cardGrid}>
              <div className={docs.infoCard}>
                <h3 className={docs.infoCardTitle}>
                  <Sparkles size={15} strokeWidth={1.75} aria-hidden="true" />
                  <span className={docs.scopePill}>submissions</span>
                </h3>
                <p className={docs.infoCardBody}>
                  Powers all <code>/v1/submissions/triage/*</code> endpoints. Rejected with{" "}
                  <code>403</code> on conversation or application routes. Pair with{" "}
                  <code>createGrouchoTriageRelay</code> behind your admin auth gate.
                </p>
              </div>
              <div className={docs.infoCard}>
                <h3 className={docs.infoCardTitle}>
                  <Lock size={15} strokeWidth={1.75} aria-hidden="true" />
                  <span className={docs.scopePill}>conversations</span>
                </h3>
                <p className={docs.infoCardBody}>
                  Powers <code>/v1/sessions/*</code> and <code>/v1/entries</code> for applicant-facing
                  relays. Cannot read private reports, applications, or triage runs.
                </p>
              </div>
              <div className={docs.infoCard}>
                <h3 className={docs.infoCardTitle}>
                  <ShieldCheck size={15} strokeWidth={1.75} aria-hidden="true" />
                  <span className={docs.scopePill}>applications</span>
                </h3>
                <p className={docs.infoCardBody}>
                  Server-only keys for reading reviewer reports, deciding applications, reporting
                  outcomes, and managing cohorts under <code>/v1/applications/*</code> and{" "}
                  <code>/v1/cohorts/*</code>.
                </p>
              </div>
            </div>
          </section>

          {/* Zero-PII Privacy Model */}
          <section id="privacy" className={docs.section}>
            <div className={docs.sectionHead}>
              <h2 className={docs.sectionTitle}>Zero-PII privacy &amp; email ownership</h2>
              <p className={docs.sectionLead}>
                Clients (such as artist curation dashboards) retain complete ownership of submission
                rows and artist contact emails while Groucho performs duplicate &amp; spam detection
                without storing sensitive PII.
              </p>
            </div>
            <div className={docs.cardGrid}>
              <div className={docs.infoCard}>
                <h3 className={docs.infoCardTitle}>1. Client-side PII hashing</h3>
                <p className={docs.infoCardBody}>
                  <code>prepareSubmissionsForTriage(rows)</code> clones rows in memory and replaces{" "}
                  <code>email</code>, <code>submitterEmail</code>, and phone fields with
                  deterministic <code>hashed:&lt;16-hex&gt;</code> tokens before transit. Your
                  original array keeps every real email intact.
                </p>
              </div>
              <div className={docs.infoCard}>
                <h3 className={docs.infoCardTitle}>2. Server-side redaction</h3>
                <p className={docs.infoCardBody}>
                  Even if raw emails reach <code>/discover</code> or <code>/analyze</code>,
                  submitter values are masked into <code>submitter #&lt;hash&gt;</code> and free-text
                  snippets pass through <code>redactPiiInText()</code> before persistence or LLM calls.
                </p>
              </div>
              <div className={docs.infoCard}>
                <h3 className={docs.infoCardTitle}>3. Host-side queue hydration</h3>
                <p className={docs.infoCardBody}>
                  <code>applyTriageToSubmissions(rows, state)</code> joins Groucho&apos;s squashes,
                  flags, and curator notes back onto your typed rows—exposing real emails on both{" "}
                  <code>visibleRows</code> and merged <code>squashedRows</code>.
                </p>
              </div>
            </div>
          </section>

          {/* SDK Quickstart */}
          <section id="sdk" className={docs.section}>
            <div className={docs.sectionHead}>
              <h2 className={docs.sectionTitle}>@groucho-gatekeeper/sdk</h2>
              <p className={docs.sectionLead}>
                Use the official TypeScript SDK for a server-side admin relay, headless client calls,
                or composable React dashboard primitives styled with CSS custom properties.
              </p>
            </div>
            <CodeBlock
              tabs={[
                { id: "relay", label: "Next.js Relay", content: SDK_SNIPPETS.relay },
                { id: "headless", label: "Headless Client", content: SDK_SNIPPETS.headless },
                { id: "react", label: "React Widgets", content: SDK_SNIPPETS.react },
                { id: "css", label: "CSS Theme", content: SDK_SNIPPETS.css },
              ]}
              defaultTab={sdkTab}
              copyKeyPrefix="sdk"
              copiedKey={copiedKey}
              onCopy={(key, text) => {
                const parts = key.split(":")
                const tabId = parts[parts.length - 1] as SdkSnippetKey
                if (tabId in SDK_SNIPPETS) setSdkTab(tabId)
                handleCopy(key, text)
              }}
            />
          </section>

          {/* Field Roles Table */}
          <section id="field-roles" className={docs.section}>
            <div className={docs.sectionHead}>
              <h2 className={docs.sectionTitle}>Submission triage field roles</h2>
              <p className={docs.sectionLead}>
                Assigned automatically by <code>/discover</code> and editable via{" "}
                <code>PUT /v1/submissions/triage/config</code>.
              </p>
            </div>
            <div className={docs.tableBox}>
              <table className={docs.table}>
                <thead>
                  <tr>
                    <th>Role</th>
                    <th>Behavior</th>
                  </tr>
                </thead>
                <tbody>
                  {FIELD_ROLE_DOCS.map((item) => (
                    <tr key={item.role}>
                      <td>
                        <code>{item.role}</code>
                      </td>
                      <td>{item.purpose}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          {/* Endpoint Groups */}
          {filteredEndpoints.length === 0 ? (
            <div className={docs.emptyNotice}>
              No endpoints match &ldquo;{query}&rdquo;. Clear the search filter to browse all{" "}
              {API_ENDPOINTS.length} endpoints.
            </div>
          ) : (
            API_GROUPS.map((group) => {
              const items = endpointsByGroup.get(group.id) ?? []
              if (items.length === 0) return null
              return (
                <section key={group.id} id={group.id} className={docs.section}>
                  <div className={docs.sectionHead}>
                    <div className={docs.endpointTop}>
                      <h2 className={docs.sectionTitle}>{group.title}</h2>
                      <span className={docs.scopePill}>scope: {group.scope}</span>
                    </div>
                    <p className={docs.sectionLead}>{group.tagline}</p>
                  </div>

                  {items.map((ep) => {
                    const codeTabs: Array<{ id: CodeTab; label: string; content: string }> = [
                      { id: "curl", label: "cURL", content: buildCurlCommand(ep, baseUrl) },
                      { id: "sdk", label: "SDK", content: ep.sdkExample },
                      { id: "response", label: "Response", content: ep.responseExample },
                    ]
                    return (
                      <article key={ep.id} id={ep.id} className={docs.endpointCard}>
                        <div className={docs.endpointSpec}>
                          <div className={docs.endpointTop}>
                            <span className={`${docs.methodBadge} ${methodClass(ep.method)}`}>
                              {ep.method}
                            </span>
                            <span className={docs.endpointPath}>{ep.path}</span>
                            <span className={docs.scopePill}>{ep.scope}</span>
                          </div>
                          <h3 className={docs.endpointSummary}>{ep.summary}</h3>
                          <p className={docs.endpointDesc}>{ep.description}</p>

                          {ep.parameters && ep.parameters.length > 0 ? (
                            <>
                              <p className={docs.subHeading}>Parameters</p>
                              <div className={docs.paramList}>
                                {ep.parameters.map((param) => (
                                  <div key={`${param.in}-${param.name}`} className={docs.paramRow}>
                                    <div>
                                      <div className={docs.paramName}>
                                        {param.name}
                                        {param.required ? " *" : ""}
                                      </div>
                                      <div className={docs.paramMeta}>
                                        {param.in} · {param.type}
                                      </div>
                                    </div>
                                    <div>{param.description}</div>
                                  </div>
                                ))}
                              </div>
                            </>
                          ) : null}

                          <p className={docs.subHeading}>Responses</p>
                          <div className={docs.statusRow}>
                            {ep.statuses.map((st) => (
                              <span key={st.code} className={docs.statusChip}>
                                <strong>{st.code}</strong> {st.meaning}
                              </span>
                            ))}
                          </div>
                        </div>

                        <CodeBlock
                          tabs={codeTabs}
                          defaultTab="curl"
                          copyKeyPrefix={ep.id}
                          copiedKey={copiedKey}
                          onCopy={handleCopy}
                        />
                      </article>
                    )
                  })}
                </section>
              )
            })
          )}

          {/* Errors & Rate Limits */}
          <section id="errors" className={docs.section}>
            <div className={docs.sectionHead}>
              <h2 className={docs.sectionTitle}>Errors &amp; rate limits</h2>
              <p className={docs.sectionLead}>
                All errors return JSON with an <code>error</code> string and{" "}
                <code>Cache-Control: no-store</code>. Triage endpoints also pass{" "}
                <code>Retry-After</code> on <code>429</code> responses.
              </p>
            </div>
            <div className={docs.tableBox}>
              <table className={docs.table}>
                <thead>
                  <tr>
                    <th>Status</th>
                    <th>Error</th>
                    <th>When it occurs</th>
                  </tr>
                </thead>
                <tbody>
                  {ERROR_CODES_DOCS.map((err) => (
                    <tr key={err.status}>
                      <td style={{ fontVariantNumeric: "tabular-nums" }}>
                        <strong>{err.status}</strong>
                      </td>
                      <td>{err.title}</td>
                      <td>{err.detail}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </main>
      </div>
    </div>
  )
}
