import type { CSSProperties, ReactNode } from 'react'
import './ui.css'

/**
 * Line boxes the bars stand in for. A text size keeps the line height of the text it replaces
 * (small 13/18, line 14/20, body 15/22, title 20/28, display 28/32) and draws a thinner bar inside it;
 * a control size is the whole box (a small button 30, a field 36, a section number 24).
 */
export type SkeletonSize = 'small' | 'line' | 'body' | 'title' | 'display' | 'button' | 'field' | 'mark'

/** One placeholder bar. Purely visual: screen readers hear the `Skeleton` status text instead. */
export function SkeletonBar({ size = 'body', width, className = '' }: { size?: SkeletonSize; width?: CSSProperties['width']; className?: string }) {
  return <span aria-hidden="true" className={`xp-ui-skeleton-bar xp-ui-skeleton-bar--${size}${className ? ` ${className}` : ''}`} style={width === undefined ? undefined : { width }} />
}

/**
 * A screen's loading state in the shape of what will load. `children` lay out bars with the screen's own
 * classes so the real content replaces them without moving; `label` ("Loading tests…") is announced, not shown.
 */
export function Skeleton({ label, className, children }: { label: string; className?: string; children: ReactNode }) {
  return <div className="xp-ui-skeleton" data-skeleton>
    <span role="status" className="xp-ui-sr-only">{label}</span>
    <div aria-hidden="true" className={className}>{children}</div>
  </div>
}
