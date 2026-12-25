'use client'
import { READINESS_COPY } from '../../testSurface/copy/readiness.js'
import { canStartTest, hasBrowserWritablePrimary, readyToStart } from '../../testSurface/readinessRead.js'
import { METRICS_COPY } from '../../testSurface/copy/metrics.js'
import { useScheduleClock } from '../../testSurface/format/useScheduleClock.js'
import { useState } from 'react'
import { Banner } from '../../ui/Feedback.js'
import type { ActionTestApi, SurfaceProps } from '../../testSurface/surface/contracts.js'
import { availableActions, type ExperimentAction } from '../../testSurface/actions/actions.model.js'
import { LifecycleButton, LifecycleDialog } from '../../testSurface/actions/LifecycleAction.js'
import { actionWaitMessage } from '../../testSurface/surface/readiness/SaveStatus.js'

/** The sidebar's lifecycle actions, in the lifecycle model's order. */
export function quickTestActions(test: ActionTestApi, surface: SurfaceProps, now: number) {
  const doc = test.doc!
  const actions = availableActions({ ...doc, now, timeZone: surface.timeZone, canManage: surface.canManage, canReadResults: surface.canReadResults })
    .filter(action => doc.status === 'running' || doc.status === 'paused' || action.id === 'start')
  const start = actions.some(action => action.id === 'start')
  const startVisible = start && readyToStart(test, surface.editorPlacementMessage) && !test.hasUnsaved
  const visible = test.statusReadPending ? [] : actions.filter(action => action.id !== 'start' || startVisible)
  return { start, startVisible, visible }
}

/** Render sidebar actions in the lifecycle model's order. */
export function QuickTestActions({ test, surface }: { test: ActionTestApi; surface: SurfaceProps }) {
  const [confirm, setConfirm] = useState<ExperimentAction | null>(null)
  const doc = test.doc!
  const now = useScheduleClock([doc], surface.timeZone)
  const { start, startVisible, visible } = quickTestActions(test, surface, now)
  const ready = canStartTest(test, surface.editorPlacementMessage)
  const wait = start ? actionWaitMessage(test) : undefined
  const triggers = confirm && !visible.some(action => action.id === confirm.id) ? [...visible, confirm] : visible
  return <>
    {!test.statusReadPending && start && hasBrowserWritablePrimary(test.preflight, doc.metrics?.primary)
      ? <Banner tone="warning">{METRICS_COPY.browserWritablePrimary}</Banner> : null}
    {wait ? <p role="status">{wait}</p> : null}
    {startVisible ? <p role="status">{READINESS_COPY.ready}</p> : null}
    {triggers.length ? <div className="xp-ui-button-group xp-slot-lifecycle">
      {triggers.map(action => <LifecycleButton key={action.id} action={action}
        reason={action.unavailable} disabled={action.id === 'start' && !ready && !confirm} ariaDisabled={!!confirm}
        onClick={() => { if (!confirm) setConfirm(action) }} />)}
    </div> : null}
    {confirm ? <div onClickCapture={event => {
      // Goal creation and other dialog links must leave the current page open.
      const link = (event.target as Element).closest<HTMLAnchorElement>('a[href]')
      if (link && !link.getAttribute('href')?.startsWith('#')) { link.target = '_blank'; link.rel = 'noopener noreferrer' }
    }}><LifecycleDialog test={test} surface={surface} action={confirm} onClose={() => setConfirm(null)} /></div> : null}
  </>
}
