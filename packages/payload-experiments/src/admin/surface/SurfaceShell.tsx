'use client'

import '../theme.css'
import { useContext, useEffect, type ReactNode } from 'react'
import { formatAdminURL } from 'payload/shared'
import { Breadcrumb } from '../../ui/Breadcrumb.js'
import { Button } from '../../ui/Button.js'
import { SURFACE_COPY } from '../../testSurface/copy/surface.js'
import { XpStepNavContext } from './useXpStepNav.js'
import './surface.css'

export interface SurfaceShellProps {
  adminRoute: string
  children: ReactNode
  crumbs?: Array<{ label: string; href?: string }> | null
  title?: string
  status?: ReactNode
  actions?: ReactNode
  subtitle?: ReactNode
  className?: string
  dynamicTitle?: boolean
}
export function SurfaceShell({ adminRoute, children, crumbs = [{ label: SURFACE_COPY.title }],
  title = SURFACE_COPY.title, status, actions, subtitle, className, dynamicTitle = false }: SurfaceShellProps) {
  const stepNav = useContext(XpStepNavContext)
  const route = stepNav?.route
  const items = stepNav?.items.length && route !== 'home' && route !== 'goals'
    ? stepNav.items.map(({ label, url }) => ({ label, href: url }))
    : crumbs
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
      {crumbs && <div className="xp-tests-container xp-tests-shell-top">
        <Breadcrumb items={items ?? []} />
        <Button variant="quiet" size="sm" href={formatAdminURL({ adminRoute })}>{SURFACE_COPY.backToAdmin}</Button>
      </div>}
      <div className="xp-tests-container xp-tests-shell-main">
        <div className="xp-tests-shell-heading"><div className="xp-tests-shell-title"><h1 tabIndex={-1} data-dialog-focus-fallback>{title}</h1>{status}</div>
          {subtitle ? <div className="xp-tests-shell-subtitle">{subtitle}</div> : null}</div>
        {actions ? <div className="xp-tests-shell-actions">{actions}</div> : null}
      </div>
    </header>
    <main className="xp-tests-container xp-tests-main">{children}</main>
  </div>
}
