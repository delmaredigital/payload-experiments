'use client'
import { fetchAllDocs } from '../../../lib/fetchAllDocs.js'
import { Select } from '../../../ui/Inputs.js'
import { useId } from 'react'
import { Button } from '../../../ui/Button.js'
import { Fragment, useEffect, useMemo, useState } from 'react'
import { surfaceUrls } from '../../surfaceUrls.js'
import type { SectionProps } from '../contracts.js'
import { TEST_PAGE as C } from '../../copy/testPage.js'
import { METRICS_COPY } from '../../copy/metrics.js'
import { isClickSource, validClickSource } from '../../../goals/key.js'
import type { ClickKeysResult } from '../../../types/endpoints.js'
import { createApi } from '../../api.js'
import { sourceFor } from '../../metricSource.model.js'
import { reviewView } from '../../review/review.model.js'
import { FieldErrors, ReadOnly, reasonFor, save, SelectEdit } from './fields.js'
import { Section } from './Section.js'
import { readinessCaveats } from '../readiness/readiness.model.js'
import { Caveats } from '../readiness/Caveats.js'

type Metric = { id: string | number; name: string; source: string }
export function GoalSection({ test, surface, embedded = false }: SectionProps & { embedded?: boolean }) {
  const api = useMemo(() => createApi(surface.apiRoute), [surface.apiRoute])
  const [clickKeys, setClickKeys] = useState<ClickKeysResult['keys']>([])
  const [metrics, setMetrics] = useState<Metric[]>([])
  const [failed, setFailed] = useState(false)
  const [loaded, setLoaded] = useState(false)
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    const controller = new AbortController()
    void (async () => {
      try {
        await Promise.resolve()
        if (controller.signal.aborted) return
        const response = await fetchAllDocs<Metric>(`${surface.apiRoute.replace(/\/$/, '')}/xp-metrics?depth=0`, {
          credentials: 'include', signal: controller.signal,
        })
        if (!response.ok) throw new Error()
        if (!controller.signal.aborted) { setMetrics(response.docs); setFailed(false); setLoaded(true) }
      } catch { if (!controller.signal.aborted) setFailed(true) }
    })()
    return () => controller.abort()
  }, [surface.apiRoute, attempt])
  const doc = test.doc!
  useEffect(() => {
    if (!surface.canManage) { setClickKeys([]); return }
    let active = true
    let lastReturn = -Infinity
    let sequence = 0
    async function loadKeys() {
      const request = ++sequence
      const result = await api.clickKeys(doc.id)
      if (active && request === sequence) setClickKeys(result.ok && Array.isArray(result.data?.keys) ? result.data.keys : [])
    }
    const focus = () => {
      if (document.visibilityState !== 'visible' || Date.now() - lastReturn < 100) return
      lastReturn = Date.now()
      void loadKeys()
    }
    const visible = () => { if (document.visibilityState === 'visible') focus() }
    void loadKeys()
    window.addEventListener('focus', focus); document.addEventListener('visibilitychange', visible)
    return () => { active = false; window.removeEventListener('focus', focus); document.removeEventListener('visibilitychange', visible) }
  }, [api, doc.id, surface.canManage])
  const reason = reasonFor(test, 'metrics')
  useEffect(() => {
    if (embedded || !loaded) return
    const url = new URL(window.location.href)
    const goalId = url.searchParams.get('goal')
    if (goalId == null) return
    url.searchParams.delete('goal')
    window.history.replaceState(window.history.state, '', `${url.pathname}${url.search}${url.hash}`)
    const goal = metrics.find(metric => String(metric.id) === goalId)
    if (!reason && goal) {
      save(test, 'metrics', () => ({ metrics: { ...doc.metrics, primary: goal.id,
        guardrails: doc.metrics?.guardrails?.filter(id => String(id) !== goalId), secondary: doc.metrics?.secondary?.filter(id => String(id) !== goalId) } }))
    }
  }, [embedded, loaded, metrics, reason, doc.metrics, test])
  const unknownGoal = loaded ? C.missingGoal : C.goalUnavailable
  // A goal reads as its name on every screen of the test, editable or locked; the "On this page" group says where a click goal is.
  const options = metrics.map(metric => ({ value: String(metric.id), label: metric.name }))
  const onPage = new Set(metrics.flatMap(metric => isClickSource(metric.source) && clickKeys.some(row => row.key === metric.source.slice(6)) ? [String(metric.id)] : []))
  const chosen = [doc.metrics?.primary, ...(doc.metrics?.guardrails ?? []), ...(doc.metrics?.secondary ?? [])].filter(id => id != null).map(String)
  const visible = [...options]
  for (const id of chosen) if (!visible.some(option => option.value === id)) visible.push({ value: id, label: unknownGoal })
  const otherGoals = visible.filter(option => option.value !== String(doc.metrics?.primary ?? '') && (!reason || chosen.includes(option.value)))
  const otherCount = new Set([...(doc.metrics?.guardrails ?? []), ...(doc.metrics?.secondary ?? [])].map(String).filter(id => id !== String(doc.metrics?.primary ?? ''))).size
  const [otherOpen, setOtherOpen] = useState(otherCount > 0)
  const [previousCount, setPreviousCount] = useState(otherCount)
  if (previousCount !== otherCount) {
    setPreviousCount(otherCount)
    if (previousCount === 0 && otherCount > 0) setOtherOpen(true)
  }
  const roleId = useId()
  const goalGroups = onPage.size ? [
    { options: [{ value: '', label: C.chooseGoal }] },
    { label: C.clickPageGroup, options: visible.filter(option => onPage.has(option.value)) },
    { options: visible.filter(option => !onPage.has(option.value)) },
  ] : undefined
  const originalId = (value: string) => metrics.find(metric => String(metric.id) === value)?.id
    ?? [test.doc!.metrics?.primary, ...(test.doc!.metrics?.guardrails ?? []), ...(test.doc!.metrics?.secondary ?? [])].find(id => id != null && String(id) === value)
  const changePrimary = (value: string) => {
    const id = value ? originalId(value) : null
    if (id === undefined || id === (test.doc!.metrics?.primary ?? null)) return
    save(test, 'metrics', () => ({ metrics: { ...test.doc!.metrics, primary: id,
      guardrails: test.doc!.metrics?.guardrails?.filter(saved => String(saved) !== value),
      secondary: test.doc!.metrics?.secondary?.filter(saved => String(saved) !== value) } }))
  }
  const setRole = (value: string, role: string) => save(test, 'metrics', () => {
    const current = test.doc!.metrics
    const id = originalId(value)
    const guardrails = (current?.guardrails ?? []).filter(saved => String(saved) !== value)
    const secondary = (current?.secondary ?? []).filter(saved => String(saved) !== value)
    return { metrics: { ...current,
      guardrails: role === 'guardrails' && id != null ? [...guardrails, id] : guardrails,
      secondary: role === 'secondary' && id != null ? [...secondary, id] : secondary } }
  })
  const display = (ids: Array<string | number>) => ids.length ? ids.map(id => options.find(option => option.value === String(id))?.label ?? unknownGoal).join(', ') : C.noGoal
  const primary = metrics.find(metric => String(metric.id) === String(doc.metrics?.primary))
  const primarySource = sourceFor(primary?.source, surface.metricSources)
  const kind = primarySource?.kind
  // Goal warnings sit under the goal they concern, not in the action bar.
  const goalCaveats = readinessCaveats(test, surface.adminRoute).filter(caveat => caveat.section === 'win')
  const caveatsFor = (metricId: string | undefined) => goalCaveats.filter(caveat => caveat.metricId === metricId)
  const primaryId = doc.metrics?.primary == null ? undefined : String(doc.metrics.primary)
  const otherIds = new Set(otherGoals.map(option => option.value))
  const looseCaveats = goalCaveats.filter(caveat => caveat.metricId === undefined || (caveat.metricId !== primaryId && !otherIds.has(caveat.metricId)))
  const baseline = test.preflight?.baseline && String(test.preflight.baseline.metricId) === String(doc.metrics?.primary)
    ? reviewView(test.preflight, { primaryMetricKind: kind }).baseline : null
  return <Section surface={surface} test={test} sectionId="win">
    {failed ? <div role="alert" className="xp-goal-retry xp-ui-button-group"><span>{C.goalsError}</span>
      <Button onClick={() => setAttempt(n => n + 1)}>{C.retry}</Button>
    </div> : null}
    <p>{C.goalHelp}</p>
    <SelectEdit labelAction={<span className="xp-ui-button-group"><Button variant="link" size="sm" href={surfaceUrls.goals(surface.adminRoute, !reason ? { return: String(doc.id) } : undefined)}>{C.manageGoals}</Button></span>} label={C.goal} value={loaded && !primary ? '' : String(doc.metrics?.primary ?? '')} options={[{ value: '', label: C.chooseGoal }, ...visible]} groups={goalGroups} reason={reason} readOnlyValue={display(doc.metrics?.primary == null ? [] : [doc.metrics.primary])} onCommit={changePrimary} />
    {validClickSource(primary?.source) ? <p>{METRICS_COPY.clickPrimary}</p>
      : primarySource?.clientWritable && primarySource.kind !== 'revenue' ? <p>{METRICS_COPY.browserWritablePrimary}</p> : null}
    <Caveats caveats={[...caveatsFor(primaryId), ...looseCaveats]} />
    {baseline ? <p>{primary?.name ? `${primary.name}: ` : ''}{baseline}</p> : null}
    <FieldErrors test={test} path="metrics.primary" />
    {otherGoals.length ? <details className="xp-other-goals" open={otherOpen} onToggle={event => setOtherOpen(event.currentTarget.open)}>
      <summary>{otherCount ? `${C.otherGoalsTitle} · ${otherCount}` : C.otherGoals}</summary>
      <div className="xp-other-goal-list">{otherGoals.map((option, index) => {
        const role = doc.metrics?.guardrails?.some(id => String(id) === option.value) ? 'guardrails'
          : doc.metrics?.secondary?.some(id => String(id) === option.value) ? 'secondary' : ''
        const label = option.label
        const notes = <Caveats caveats={caveatsFor(option.value)} />
        if (reason) return <Fragment key={option.value}><ReadOnly label={label} value={role === 'guardrails' ? C.mustNotWorsen : C.watch} />{notes}</Fragment>
        return <Fragment key={option.value}><Select id={`${roleId}-${index}`} label={label} value={role}
          onChange={event => setRole(option.value, event.target.value)}>
          <option value="">{C.dontTrack}</option><option value="secondary">{C.watch}</option><option value="guardrails">{C.mustNotWorsen}</option>
        </Select>{notes}</Fragment>
      })}</div>
      {!reason ? <p>{C.otherGoalsHelp}</p> : null}
      <FieldErrors test={test} path="metrics.guardrails" /><FieldErrors test={test} path="metrics.secondary" />
    </details> : null}
    {test.errors.metrics ? <p role="alert">{test.errors.metrics}</p> : null}
  </Section>
}
