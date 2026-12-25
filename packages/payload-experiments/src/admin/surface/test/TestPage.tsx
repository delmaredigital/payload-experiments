'use client'
import type { DocId } from '../../../types/contracts.js'
import type { SurfaceProps, TestDocApi } from '../../../testSurface/surface/contracts.js'
import { TestSurface, isTestLoading } from '../../../testSurface/surface/test/TestSurface.js'
import { TEST_PAGE as C } from '../../../testSurface/copy/testPage.js'
import { formatAdminURL } from '../../../testSurface/format/adminURL.js'
import { surfaceUrls } from '../../../testSurface/surfaceUrls.js'
import { Button } from '../../../ui/Button.js'
import { useScheduleClock } from '../../../testSurface/format/useScheduleClock.js'
import { scheduleStatus } from '../../../testSurface/format/scheduleStatus.js'
import { StatusChip } from '../../../ui/StatusChip.js'
import { useXpStepNav } from '../useXpStepNav.js'
import type { ReactNode } from 'react'
import { SurfaceShell } from '../SurfaceShell.js'
import { HeaderStatus } from '../HeaderStatus.js'

export function TestPage({ id, surface, onTitleChange }: { id: DocId; surface: SurfaceProps; onTitleChange?: (title: string) => void }) {
  return <TestSurface id={id} surface={surface} onTitleChange={onTitleChange} renderFrame={({ test, children }) => <TestPageFrame test={test} surface={surface}>{children}</TestPageFrame>} />
}

function TestPageFrame({ test, surface, children }: { test: TestDocApi; surface: SurfaceProps; children: ReactNode }) {
  const doc = test.doc
  const now = useScheduleClock(doc ? [doc] : [], surface.timeZone)
  const schedule = doc ? scheduleStatus(doc, now, test.preflight?.timing, surface.timeZone, test.preflight?.pauseAttribution) : undefined
  // While the page loads its title is a bar, not the stand-in word "Test".
  const loading = !doc && isTestLoading(test)
  const crumbs = [{ label: C.tests, url: surfaceUrls.home(surface.adminRoute) }, ...loading ? [] : [{ label: doc?.name ?? C.test }]]
  useXpStepNav(crumbs)
  return <SurfaceShell adminRoute={surface.adminRoute} title={doc?.name ?? C.test} dynamicTitle={Boolean(doc?.name)} loading={loading} className="xp-test-setup-shell"
      crumbs={[...crumbs.map(({ label, url }) => ({ label, href: url })), ...loading ? [{ label: '', loading: true }] : []]}
      status={doc ? <HeaderStatus kind={C.kinds[doc.kind]}>{!test.statusReadPending ? <StatusChip status={schedule?.status ?? doc.status} /> : null}</HeaderStatus> : undefined}
      subtitle={!test.statusReadPending && schedule?.line ? <p role="status">{schedule.line}</p> : undefined}
      actions={doc && !test.statusReadPending && surface.canReadResults && doc.status !== 'draft'
        ? <Button variant="secondary" href={formatAdminURL({ adminRoute: surface.adminRoute, path: `/experiments/${encodeURIComponent(String(doc.id))}/results` })}>{C.results}</Button> : undefined}>
      {children}
    </SurfaceShell>
}
