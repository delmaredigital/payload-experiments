import type { Status } from '../types/contracts.js'
import { statusLabel } from '../testSurface/labels.js'
import { STATUS_TOOLTIPS } from './copy/status.js'

export type PillTone = 'neutral' | 'success' | 'warning' | 'info' | 'muted'
const TONES: Record<Status, PillTone> = {
  draft: 'neutral', running: 'success', stopped: 'warning', decided: 'info', archived: 'muted',
  paused: 'success', // 0.5 T3/T8 refines
}
export function statusPill({ status, arms = [], decision }: {
  status: Status
  arms?: readonly { key: string; label?: string }[] | null
  decision?: { winnerArm?: string | null; holdoutReleasedAt?: string | null } | null
}): { label: string; tone: PillTone; tooltip: string } {
  const holdout = status === 'decided' && arms?.some(group => group.key === 'holdout')
    && Boolean(decision?.winnerArm) && decision?.winnerArm !== 'control' && !decision?.holdoutReleasedAt
  const tooltip = status === 'stopped' ? STATUS_TOOLTIPS.stopped(arms?.find(group => group.key === 'control')?.label)
    : holdout ? STATUS_TOOLTIPS.decidedWithHoldout : STATUS_TOOLTIPS[status === 'paused' ? 'running' : status] // 0.5 T3/T8 refines
  return { label: statusLabel(status), tone: TONES[status], tooltip }
}
