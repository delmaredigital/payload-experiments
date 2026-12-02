'use client'
import { READINESS_COPY } from '../../testSurface/copy/readiness.js'
import { canStartTest, hasBrowserWritablePrimary, readyToStart } from '../../testSurface/readinessRead.js'
import { METRICS_COPY } from '../../testSurface/copy/metrics.js'
import { useState } from 'react'
import { Button } from '../../ui/Button.js'
import { Banner } from '../../ui/Feedback.js'
import type { ActionTestApi, SurfaceProps } from '../../testSurface/surface/contracts.js'
import { availableActions, type ExperimentAction } from '../../testSurface/actions/actions.model.js'
import { ConfirmAction } from '../../testSurface/surface/readiness/ActionDialogs.js'
import { actionWaitMessage } from '../../testSurface/surface/readiness/SaveStatus.js'

/** Same transition runner and confirmation as the drawer; Decide stays there. */
export function QuickTestActions({ test, surface }: { test: ActionTestApi; surface: SurfaceProps }) {
  const [confirm, setConfirm] = useState<ExperimentAction | null>(null)
  const doc = test.doc!
  const action = availableActions({ ...doc, canManage: surface.canManage }).find(item =>
    doc.status === 'draft' || doc.status === 'stopped' ? item.id === 'start' : doc.status === 'running' && item.id === 'stop')
  if (!action && !confirm) return null
  const displayedAction = confirm ?? action!
  const ready = canStartTest(test, surface.editorPlacementMessage)
  const showAction = displayedAction.id !== 'start' || readyToStart(test, surface.editorPlacementMessage) && !test.hasUnsaved
  const wait = displayedAction.id === 'start' ? actionWaitMessage(test) : undefined
  return <>
    {!test.statusReadPending && displayedAction.id === 'start' && hasBrowserWritablePrimary(test.preflight, doc.metrics?.primary)
      ? <Banner tone="warning">{METRICS_COPY.browserWritablePrimary}</Banner> : null}
    {wait ? <p role="status">{wait}</p> : null}
    {showAction && displayedAction.id === 'start' ? <p role="status">{READINESS_COPY.ready}</p> : null}
    {confirm || showAction && !test.statusReadPending ? <Button disabled={!confirm && displayedAction.id === 'start' && !ready}
      aria-disabled={!!confirm || undefined} onClick={event => {
        if (confirm || !action) return
        event.currentTarget.focus()
        setConfirm(action)
      }}>{displayedAction.label}</Button> : null}
    {confirm ? <ConfirmAction test={test} surface={surface} action={confirm} winnerLabel="" onClose={() => setConfirm(null)} /> : null}
  </>
}
