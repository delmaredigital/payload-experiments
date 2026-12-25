'use client'
import type { DataQualityItem } from './results.model.js'
import { RESULTS_COPY as C } from '../copy/results.js'
import './results.css'

const quality = (item: DataQualityItem) => item.id === 'schedule-population' ? 'ok'
  : item.id === 'srm' || item.id.startsWith('version-page-unavailable') ? 'problem' : 'watch'
/** A badge only when something needs attention; the normal case is plain text. */
export function DataQualityPanel({ items, problem = false, notes = [] }: { items: DataQualityItem[]; problem?: boolean; notes?: string[] }) {
  const overall = problem || items.some(item => quality(item) === 'problem') ? 'problem' : items.some(item => quality(item) === 'watch') ? 'watch' : 'ok'
  return <details className="xp-results-panel xp-data-quality" open={problem || items.length > 0}>
    <summary>{C.quality}{overall === 'ok'
      ? <span className="xp-results-quality-ok">{C.qualityStates.ok}</span>
      : <span className={`xp-quality-chip xp-quality-chip--${overall}`}>{C.qualityStates[overall]}</span>}</summary>
    <section aria-label={C.quality}>
      {items.length ? items.map(item => <div className="xp-quality-row" key={item.id}>
        {quality(item) !== 'ok' ? <span className={`xp-quality-chip xp-quality-chip--${quality(item)}`}>{C.qualityStates[quality(item)]}</span> : null}
        <p>{item.message}</p>{item.detail ? <p className="xp-quality-detail">{item.detail}</p> : null}
        {item.shares ? <ul>{item.shares.map((share, index) => <li key={index}>{share}</li>)}</ul> : null}
        {item.nextStep ? <p className="xp-quality-next">{item.href ? <a href={item.href}>{item.nextStep}</a> : item.nextStep}</p> : null}
      </div>) : <p className="xp-quality-row">{C.qualityOK}</p>}
      {notes.map(note => <p className="xp-quality-row xp-results-quality-note" key={note}>{note}</p>)}
    </section>
  </details>
}
