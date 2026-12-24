'use client'
import { useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import type { ResultsResponse, SummaryResponse } from '../../types/endpoints.js'
import { Button } from '../../ui/Button.js'
import type { EditorExperiment } from './editor.model.js'
import { formatCount } from '../../testSurface/results/format.js'
import { editorCopy as C } from './copy.js'

type Readout = { headline: string; people: Record<string, number> | null } | 'unavailable' | null

export function ResultsReadout({ id, api, experiment, more, onRefresh }: {
  id: string | number; api: string; experiment: EditorExperiment; more?: ReactNode; onRefresh?: () => void
}) {
  const [data, setData] = useState<Readout>(null)
  const [refresh, setRefresh] = useState(0)
  const pending = useRef(false)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    const controller = new AbortController()
    pending.current = true; setBusy(true)
    setData(null)
    async function load() {
      try {
        const [summary, results] = await Promise.all([
          fetch(`${api}/xp/experiments/summary?ids=${encodeURIComponent(id)}`, { credentials: 'include', cache: 'no-store', signal: controller.signal }),
          fetch(`${api}/xp/experiments/${encodeURIComponent(id)}/results`, { credentials: 'include', cache: 'no-store', signal: controller.signal }),
        ])
        if (!summary.ok || !results.ok) throw new Error('unavailable')
        const [summaries, result] = await Promise.all([summary.json() as Promise<SummaryResponse>, results.json() as Promise<ResultsResponse>])
        const entry = summaries[id]
        if (!entry || !Object.hasOwn(entry, 'verdict') || !Object.hasOwn(result, 'snapshot')) throw new Error('unavailable')
        if (!controller.signal.aborted) setData({ headline: entry.verdict?.headline ?? C.collecting,
          people: result.snapshot?.exposures.perArm ?? null })
      } catch { if (!controller.signal.aborted) setData('unavailable') }
      finally { if (!controller.signal.aborted) { pending.current = false; setBusy(false) } }
    }
    void load()
    return () => controller.abort()
  }, [id, api, refresh, experiment.status])
  const collecting = data && data !== 'unavailable' && data.headline === C.collecting
  return <div className="xp-slot-readout">
    <div className="xp-slot-readout-bar">
      {more}
      {collecting ? <strong className="xp-slot-readout-status">{C.collecting}</strong> : null}
      <Button variant="quiet" size="sm" className="xp-slot-readout-refresh" disabled={busy} onClick={() => {
        if (pending.current) return
        pending.current = true
        setRefresh(value => value + 1)
        onRefresh?.()
      }}>{C.refresh}</Button>
    </div>
    {data === 'unavailable' ? <p className="xp-ui-help">{C.resultsUnavailable}</p> : data ? <>
      {!collecting ? <strong>{data.headline}</strong> : null}
      {data.people ? <div className="xp-slot-people">{[
        ...experiment.arms.filter(arm => arm.kind !== 'holdout'), ...experiment.arms.filter(arm => arm.kind === 'holdout'),
      ].map(arm => <span key={arm.key}>{(arm.kind === 'holdout' ? C.holdoutPeople : C.people)(arm.label, formatCount(data.people![arm.key] ?? 0))}</span>)}</div> : null}
    </> : <p className="xp-ui-help">{C.loading}</p>}
    {busy && data ? <p role="status" className="xp-ui-help">{C.refreshing}</p> : null}
  </div>
}
