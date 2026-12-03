'use client'

import '../theme.css'
import { createContext, useContext, useEffect, type ReactNode } from 'react'
import { useStepNav } from '@payloadcms/ui'
import { formatAdminURL } from 'payload/shared'
import { Breadcrumb } from '../../ui/Breadcrumb.js'
import { Button } from '../../ui/Button.js'
import type { TestsRoute } from '../../types/surface.js'
import { SURFACE_COPY } from '../../testSurface/copy/surface.js'
import './surface.css'

export const PayloadSurfaceRoute = createContext<TestsRoute | undefined>(undefined)

function PayloadBreadcrumb({ fallback }: { fallback: NonNullable<SurfaceShellProps['crumbs']> }) {
  const { stepNav } = useStepNav()
  const items = stepNav?.flatMap(({ label, url }) => typeof label === 'string' ? [{ label, href: url }] : [])
  return <Breadcrumb items={items?.length ? items : fallback} />
}

export interface SurfaceShellProps {
  adminRoute: string
  children: ReactNode
  crumbs?: Array<{ label: string; href?: string }>
  title?: string
  status?: ReactNode
  actions?: ReactNode
  subtitle?: ReactNode
  className?: string
  dynamicTitle?: boolean
}
export function SurfaceShell({ adminRoute, children, crumbs = [{ label: SURFACE_COPY.title }],
  title = SURFACE_COPY.title, status, actions, subtitle, className, dynamicTitle = false }: SurfaceShellProps) {
  const route = useContext(PayloadSurfaceRoute)
  const showPayloadStepNav = route && route !== 'home' && route !== 'goals'
  // Custom view metadata is static in Payload 3. Use the name already loaded by the screen.
  useEffect(() => {
    if (!dynamicTitle && route !== 'goal') return
    const previous = document.title
    const next = `${title} · ${SURFACE_COPY.title}`
    document.title = next
    return () => { if (document.title === next) document.title = previous }
  }, [title, dynamicTitle, route])
  return <div className={`xp-tests-surface xp-test-surface${className ? ` ${className}` : ''}`} data-dialog-focus-scope>
    <header className="xp-tests-shell-header">
      <div className="xp-tests-container xp-tests-shell-top">
        {showPayloadStepNav ? <PayloadBreadcrumb fallback={crumbs} /> : <Breadcrumb items={crumbs} />}
        <Button variant="quiet" size="sm" href={formatAdminURL({ adminRoute })}>{SURFACE_COPY.backToAdmin}</Button>
      </div>
      <div className="xp-tests-container xp-tests-shell-main">
        <div className="xp-tests-shell-heading"><div className="xp-tests-shell-title"><h1 tabIndex={-1} data-dialog-focus-fallback>{title}</h1>{status}</div>
          {subtitle ? <div className="xp-tests-shell-subtitle">{subtitle}</div> : null}</div>
        {actions ? <div className="xp-tests-shell-actions">{actions}</div> : null}
      </div>
    </header>
    <main className="xp-tests-container xp-tests-main">{children}</main>
  </div>
}
