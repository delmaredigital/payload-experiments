'use client'
import { useEffect, useRef, useSyncExternalStore } from 'react'
import type { ReactNode } from 'react'
import type { ArmRow } from './results.model.js'

export interface DataTableProps { rows: ArmRow[]; caption: string; method: 'sequential' | 'bayesian'; metricKind: 'binomial' | 'count' | 'revenue' }
import { RESULTS_COPY as C } from '../copy/results.js'
import { CappedCell } from './CappedCell.js'
import './results.css'

export const seriesColor = (key: string) => key === 'variantA' ? 'var(--xp-series-a)' : key === 'variantB' ? 'var(--xp-series-b)' : key === 'variantC' ? 'var(--xp-series-c)' : 'var(--xp-series-muted)'
export function Swatch({ arm }: { arm: string }) { return <span className="xp-results-swatch" style={{ background: seriesColor(arm) }} aria-hidden="true" /> }

function updateScrollCues(wrap: HTMLDivElement) {
  wrap.parentElement?.classList.toggle('has-left', wrap.scrollLeft > 0)
  wrap.parentElement?.classList.toggle('has-right', wrap.scrollLeft + wrap.clientWidth < wrap.scrollWidth - 1)
}

// Matches the results page's phone layout in results.css.
const PHONE = '(max-width: 720px)'
function subscribePhone(onChange: () => void) {
  const query = typeof window === 'undefined' ? undefined : window.matchMedia?.(PHONE)
  query?.addEventListener?.('change', onChange)
  return () => query?.removeEventListener?.('change', onChange)
}
const phoneNow = () => typeof window !== 'undefined' && Boolean(window.matchMedia?.(PHONE).matches)

export function DataTable({ rows, caption, method, metricKind, leader, primary = false }: DataTableProps & { leader?: string | null; primary?: boolean }) {
  const showChance = primary && method === 'bayesian' && rows.some(row => !row.baseline && row.chanceToWin != null)
  // On a phone the change follows the version name, so it is readable without scrolling sideways.
  const phone = useSyncExternalStore(subscribePhone, phoneNow, () => false)
  const scrollRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const wrap = scrollRef.current
    if (!wrap) return
    const update = () => updateScrollCues(wrap)
    update()
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(update)
    observer?.observe(wrap)
    if (wrap.firstElementChild) observer?.observe(wrap.firstElementChild)
    window.addEventListener('resize', update)
    return () => { observer?.disconnect(); window.removeEventListener('resize', update) }
  }, [rows])
  const columns: Array<{ key: string; head: string; cell: (row: ArmRow) => ReactNode; muted?: boolean }> = [
    { key: 'people', head: C.people, cell: row => row.n },
    ...(primary && metricKind === 'binomial' ? [{ key: 'conversions', head: C.conversions, cell: (row: ArmRow) => row.value }] : []),
    { key: 'value', head: metricKind === 'binomial' ? C.rate : C.average,
      cell: row => metricKind === 'revenue' ? <CappedCell model={{ ...row.capped, notice: undefined }} /> : row.rate ?? row.capped.statistic },
    { key: 'change', head: C.lift, muted: true, cell: row => row.baseline ? '—' : row.lift ?? '—' },
    { key: 'range', head: C.ci, muted: true, cell: row => row.baseline ? '—'
      : row.comparison?.method === 'sequential' ? row.comparison.adjustedCI ?? row.comparison.ci : row.comparison?.ci ?? '—' },
    ...(showChance ? [{ key: 'chance', head: C.chanceToWin, cell: (row: ArmRow) => row.baseline ? '—' : row.chanceToWin ?? '—' }] : []),
  ]
  const ordered = phone ? [...columns.filter(column => column.key === 'change'), ...columns.filter(column => column.key !== 'change')] : columns
  return <div className="xp-data-table-frame"><div ref={scrollRef} className="xp-data-table-wrap" tabIndex={0} role="region" aria-label={caption}
    onScroll={event => updateScrollCues(event.currentTarget)}><table className="xp-data-table">
    <caption>{caption}</caption><thead><tr>
      <th scope="col">{C.group}</th>
      {ordered.map(column => <th key={column.key} scope="col" className="num">{column.head}</th>)}
    </tr></thead><tbody>{rows.map(row => <tr key={row.key} className={primary && leader && row.key === leader ? 'is-lead' : undefined}>
      <th scope="row"><span className="xp-results-group"><Swatch arm={row.key} />{row.label}</span>{row.key === 'holdout' && row.baseline ? <div className="muted">{row.baseline}</div> : null}</th>
      {ordered.map(column => <td key={column.key} className={`num${column.muted && row.baseline ? ' muted' : ''}`}>{column.cell(row)}</td>)}
    </tr>)}</tbody>
  </table></div></div>
}
