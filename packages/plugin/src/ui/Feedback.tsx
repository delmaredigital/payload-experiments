import type { ReactNode } from 'react'
import { STATUS_LABELS, displayStatus } from '../testSurface/labels.js'
import './ui.css'
export const statusLabels = { ...STATUS_LABELS, ready: 'Ready', 'needs-attention': 'Needs attention' } as const
export type UIStatus = keyof typeof statusLabels
export function StatusChip({ status, startedAt }: { status: UIStatus; startedAt?: string | null }) {
  const shown = status === 'running' ? displayStatus({ status, startedAt }) : status
  return <span className={`xp-ui-status xp-ui-status--${shown}`}>{statusLabels[shown]}</span>
}
export function Banner({ tone = 'info', children, action }: { tone?: 'info' | 'warning' | 'error'; children: ReactNode; action?: ReactNode }) {
  return <div className={`xp-ui-banner xp-ui-banner--${tone}`} role={tone === 'error' ? 'alert' : 'status'}><p>{children}</p>{action}</div>
}
export function EmptyState({ children, action }: { children: ReactNode; action: ReactNode }) { return <div className="xp-ui-empty"><p>{children}</p>{action}</div> }
