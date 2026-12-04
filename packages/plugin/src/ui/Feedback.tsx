import type { ReactNode } from 'react'
import './ui.css'
export const statusLabels = { draft: 'Draft', ready: 'Ready', running: 'Running', 'needs-attention': 'Needs attention', decided: 'Decided', archived: 'Archived', stopped: 'Stopped' } as const
export type UIStatus = keyof typeof statusLabels | 'paused'
export function StatusChip({ status }: { status: UIStatus }) {
  const displayStatus = status === 'paused' ? 'running' : status // 0.5 T3/T8 refines
  return <span className={`xp-ui-status xp-ui-status--${displayStatus}`}>{statusLabels[displayStatus]}</span>
}
export function Banner({ tone = 'info', children, action }: { tone?: 'info' | 'warning' | 'error'; children: ReactNode; action?: ReactNode }) {
  return <div className={`xp-ui-banner xp-ui-banner--${tone}`} role={tone === 'error' ? 'alert' : 'status'}><p>{children}</p>{action}</div>
}
export function EmptyState({ children, action }: { children: ReactNode; action: ReactNode }) { return <div className="xp-ui-empty"><p>{children}</p>{action}</div> }
