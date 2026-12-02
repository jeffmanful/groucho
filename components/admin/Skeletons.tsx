import type { CSSProperties, ReactNode } from "react"
import shell from "@/components/admin/admin-workspace.module.css"
import dashboard from "@/components/admin/dashboard/dashboard.module.css"
import section from "@/components/admin/applications/applications-section.module.css"
import styles from "./skeletons.module.css"

/* Ghost states for the dashboard. They have no hooks, so server fallbacks and client components can both use them. */

function Bone({ width = "100%", height = 14, style }: { width?: number | string; height?: number; style?: CSSProperties }) {
  return <span className={styles.bone} style={{ width, height, ...style }} aria-hidden="true" />
}

function Status({ label }: { label: string }) {
  return <span className={styles.hidden} role="status">{label}</span>
}

function Titles({ subtitle = 280 }: { subtitle?: number }) {
  return (
    <div className={styles.titles}>
      <Bone width={200} height={26} />
      <Bone width={subtitle} />
    </div>
  )
}

function Panel({ height, lines = 0 }: { height?: number; lines?: number }) {
  return (
    <div className={`${styles.panel} ${styles.padded}`} style={{ minHeight: height }}>
      <Bone width={150} />
      {Array.from({ length: lines }, (_, index) => <Bone key={index} width={`${78 - index * 16}%`} />)}
    </div>
  )
}

function Rows({ count }: { count: number }) {
  return (
    <div className={styles.panel}>
      {Array.from({ length: count }, (_, index) => (
        <div className={styles.row} key={index}>
          <Bone width="70%" /><Bone width="60%" /><Bone width="50%" /><Bone width="75%" /><Bone width="55%" />
        </div>
      ))}
    </div>
  )
}

/** The sidebar and page frame, shown until the signed-in workspace is known. */
export function ShellSkeleton({ children }: { children?: ReactNode }) {
  return (
    <div className={shell.shell}>
      <aside className={shell.sidebar} aria-hidden="true">
        <div className={shell.brandRow}>
          <span className={shell.brand}>groucho<span className={shell.brandDot}>.</span></span>
        </div>
        <Bone height={44} />
        <div className={styles.navRows}>
          {[112, 96, 104, 72, 80, 132].map((width) => (
            <div className={styles.navRow} key={width}><Bone width={16} height={16} /><Bone width={width} /></div>
          ))}
        </div>
        <div className={shell.sidebarFooter}>
          <div className={shell.identity}>
            <Bone width={28} height={28} style={{ borderRadius: "50%", flexShrink: 0 }} />
            <Bone width={130} />
          </div>
        </div>
      </aside>
      <div className={shell.mainColumn}>
        <div className={shell.content}>{children ?? <PageSkeleton />}</div>
      </div>
    </div>
  )
}

/** A page whose shape is not known yet: a title and its first panel. */
export function PageSkeleton({ label = "Loading page" }: { label?: string }) {
  return (
    <div className={dashboard.page}>
      <Status label={label} />
      <Titles />
      <Panel height={280} lines={3} />
    </div>
  )
}

export function OrganisationsSkeleton() {
  return (
    <div className={dashboard.page}>
      <Status label="Loading organisations" />
      <Titles subtitle={380} />
      <Rows count={4} />
    </div>
  )
}

export function ProjectOverviewSkeleton() {
  return (
    <div className={dashboard.page}>
      <Status label="Loading project overview" />
      <Titles subtitle={140} />
      <Panel height={120} lines={1} />
      <div className={styles.columns}>
        <Panel height={190} lines={2} />
        <Panel height={190} lines={2} />
      </div>
    </div>
  )
}

/** The review list: objective, figures, queues, filters, then the list beside the selected application. */
export function ApplicationsSkeleton() {
  return (
    <div className={styles.stack}>
      <Status label="Loading applications" />
      <div className={styles.inline}><Bone width={96} height={36} /><Bone width={116} height={36} /></div>
      <Panel height={96} lines={1} />
      <div className={`${styles.panel} ${styles.stats}`}>
        {[0, 1, 2, 3].map((index) => (
          <div className={styles.stat} key={index}><Bone width={104} /><Bone width={44} height={26} /></div>
        ))}
      </div>
      <div className={styles.inline}>
        {[120, 132, 148, 104, 96, 92, 108].map((width) => <Bone key={width} width={width} height={20} />)}
      </div>
      <div className={styles.inline}>
        <Bone width={260} height={36} />
        {[0, 1, 2].map((index) => <Bone key={index} width={120} height={36} />)}
      </div>
      <div className={styles.split}>
        <Rows count={6} />
        <Panel height={180} lines={2} />
      </div>
    </div>
  )
}

export function ApplicationSkeleton() {
  return (
    <div className={styles.stack}>
      <Status label="Loading application" />
      <Titles subtitle={220} />
      <div className={styles.split}>
        <Panel height={360} lines={4} />
        <Panel height={240} lines={3} />
      </div>
    </div>
  )
}

/** The applications section before its own layout arrives: heading, tabs, then the review list. */
export function ApplicationsSectionSkeleton() {
  return (
    <div className={section.workspace}>
      <Titles subtitle={420} />
      <div className={styles.inline} style={{ gap: 24 }}>
        {[52, 50, 56, 68].map((width) => <Bone key={width} width={width} height={18} />)}
      </div>
      <ApplicationsSkeleton />
    </div>
  )
}

export function ListSkeleton({ label, rows = 4 }: { label: string; rows?: number }) {
  return (
    <div className={styles.titles}>
      <Status label={label} />
      {Array.from({ length: rows }, (_, index) => <Bone key={index} width={`${88 - index * 12}%`} />)}
    </div>
  )
}
