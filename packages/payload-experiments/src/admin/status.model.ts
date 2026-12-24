import type { Status } from '../types/contracts.js'
import { displayStatus, statusLabel, type DisplayStatus } from '../testSurface/labels.js'
import { STATUS_TOOLTIPS } from './copy/status.js'

export type PillTone = 'neutral' | 'success' | 'warning' | 'info' | 'muted'
const TONES: Record<DisplayStatus, PillTone> = {
  draft: 'neutral', running: 'success', stopped: 'warning', decided: 'info', archived: 'muted',
  scheduled: 'info', paused: 'warning',
}
export function statusPill({ status: rawStatus, startedAt, arms = [], decision }: {
  status: Status
  startedAt?: string | null
  arms?: readonly { key: string; label?: string }[] | null
  decision?: { winnerArm?: string | null; holdoutReleasedAt?: string | null } | null
}, now = Date.now()): { label: string; tone: PillTone; tooltip: string } {
  const status = displayStatus({ status: rawStatus, startedAt }, now)
  const holdout = status === 'decided' && arms?.some(group => group.key === 'holdout')
    && Boolean(decision?.winnerArm) && decision?.winnerArm !== 'control' && !decision?.holdoutReleasedAt
  const tooltip = status === 'stopped' ? STATUS_TOOLTIPS.stopped(arms?.find(group => group.key === 'control')?.label)
    : holdout ? STATUS_TOOLTIPS.decidedWithHoldout : STATUS_TOOLTIPS[status]
  return { label: statusLabel(status), tone: TONES[status], tooltip }
}
