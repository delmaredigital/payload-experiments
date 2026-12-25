'use client'
import { useId, useState } from 'react'
import { Button } from '../../ui/Button.js'
import type { ActionTestApi, SurfaceProps } from '../surface/contracts.js'
import { AddMetricAction, AllocateAction, ConfirmAction } from '../surface/readiness/ActionDialogs.js'
import { ReleasePagesDialog } from '../surface/results/ReleasePages.js'
import { actionGroupLabel, availableActions, buildAudienceAction, type ActionDecision, type ExperimentAction } from './actions.model.js'
import { DecideDialog } from './DecideDialog.js'
import { useScheduleClock } from '../format/useScheduleClock.js'

export function LifecycleButton({ action, reason, showReason = true, disabled, ariaDisabled, busy, onClick }: {
  action: ExperimentAction; reason?: string; showReason?: boolean; disabled?: boolean; ariaDisabled?: boolean; busy?: boolean; onClick: () => void
}) {
  const id = useId()
  const help = showReason ? reason ?? action.hint : action.hint
  return <span className="xp-lifecycle-action">
    <Button variant={action.tone === 'danger' ? 'danger' : action.tone === 'primary' ? 'primary' : 'secondary'}
      busy={busy} disabled={disabled || !!reason} aria-disabled={ariaDisabled || undefined}
      aria-describedby={help ? id : undefined} title={!showReason ? reason : undefined}
      onClick={event => {
        if (ariaDisabled) return
        event.currentTarget.focus()
        onClick()
      }}>{action.label}</Button>
    {help ? <span className="xp-ui-help" id={id}>{help}</span> : null}
  </span>
}

export function LifecycleDialog({ action, test, surface, onClose, onSuccess }: {
  action: ExperimentAction; test: ActionTestApi; surface: SurfaceProps; onClose: () => void; onSuccess?: () => void
}) {
  const [opened] = useState(test.doc!)
  const doc = test.doc ?? opened
  const now = useScheduleClock([doc], surface.timeZone)
  const decision = doc.decision as ActionDecision | undefined
  const winner = actionGroupLabel(decision?.winnerArm ?? 'control', doc.arms.find(arm => arm.key === decision?.winnerArm)?.label)
  const props = { test, surface, onClose }
  const current = action.id === 'build-cohorts' && surface.canManage && (doc.status === 'draft' || doc.status === 'stopped')
    ? buildAudienceAction : availableActions({ ...doc, decision, timeZone: surface.timeZone, now, canManage: surface.canManage, canReadResults: surface.canReadResults })
    .find(item => item.id === action.id)
  const changed = !test.doc || doc.phase !== opened.phase || !current ||
    (action.id === 'start' && (current.label !== action.label || current.confirm.body !== action.confirm.body))
  if (action.id === 'decide') return <DecideDialog refresh="results-page" name={opened.name} id={opened.id} phase={opened.phase} checks={test.preflight?.checks}
    apiRoute={surface.apiRoute} pending={test.statusReadPending} unavailable={changed}
    onClose={onClose} onRefusal={() => { void test.reload() }}
    onSuccess={result => { test.acceptTransition?.({ doc: result }); onClose(); void test.reload() }} />
  if (action.id === 'release-pages') return <ReleasePagesDialog name={opened.name} id={opened.id} phase={opened.phase} apiRoute={surface.apiRoute}
    disabled={test.statusReadPending || changed} onClose={onClose}
    onRefusal={status => { if ([401, 403, 404, 409, 422].includes(status)) void test.reload() }}
    onSuccess={doc => { test.acceptTransition?.({ doc }); void test.reload() }} />
  if (action.id === 'allocate') return <AllocateAction {...props} />
  if (action.id === 'add-metric') return <AddMetricAction {...props} />
  return <ConfirmAction {...props} action={action} winnerLabel={winner} now={now} unavailable={changed} onSuccess={onSuccess} />
}
