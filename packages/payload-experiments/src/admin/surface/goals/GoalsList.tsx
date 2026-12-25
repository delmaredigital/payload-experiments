'use client'
import { surfaceUrls } from '../../../testSurface/surfaceUrls.js'
import { sourceFor } from '../../../testSurface/metricSource.model.js'
import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation.js'
import { formatAdminURL } from 'payload/shared'
import { Banner, EmptyState } from '../../../ui/Feedback.js'
import { Button } from '../../../ui/Button.js'
import { SearchInput } from '../../../ui/SearchInput.js'
import type { SurfaceProps } from '../../../testSurface/surface/contracts.js'
import { SurfaceShell } from '../SurfaceShell.js'
import { ListSkeleton } from '../ListSkeleton.js'
import { useXpStepNav } from '../useXpStepNav.js'
import { RowMenu } from '../TestRowMenu.js'
import { SURFACE_COPY } from '../../../testSurface/copy/surface.js'
import { GOALS_COPY as C, goalsNoMatches, goalUsedBy } from '../../copy/goals.js'
import { METRIC_KIND_LABELS } from '../../../testSurface/copy/metrics.js'
import { goalUsage } from './goals.model.js'
import type { Goal, GoalUsageTest } from './goals.model.js'
import { goalPages } from './data.js'
import { DeleteGoalDialog } from './DeleteGoalDialog.js'
import './goals.css'

export function GoalsList({ surface, returnToTest }: { surface: SurfaceProps; returnToTest?: string }) {
  useXpStepNav([{ label: SURFACE_COPY.title, url: surfaceUrls.home(surface.adminRoute) }, { label: C.title }])
  const router = useRouter()
  const [data, setData] = useState<{ goals: Goal[]; tests: GoalUsageTest[] }>()
  const [error, setError] = useState('')
  const [attempt, setAttempt] = useState(0)
  const [search, setSearch] = useState('')
  const [deleting, setDeleting] = useState<Goal>()
  const returnQuery = returnToTest ? `?${new URLSearchParams({ return: returnToTest })}` : ''
  const url = (path: `/${string}`) => formatAdminURL({ adminRoute: surface.adminRoute, path })
  useEffect(() => {
    const controller = new AbortController()
    setData(undefined); setError('')
    const base = surface.apiRoute.replace(/\/$/, '')
    void Promise.all([goalPages<Goal>(base, 'xp-metrics', controller.signal), goalPages<GoalUsageTest>(base, 'xp-experiments', controller.signal)])
      .then(([goals, tests]) => { if (!controller.signal.aborted) setData({ goals, tests }) })
      .catch((cause: unknown) => { if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : C.loadError) })
    return () => controller.abort()
  }, [surface.apiRoute, attempt])
  const usage = goalUsage(data?.tests ?? [])
  const query = search.trim().toLocaleLowerCase('en-US')
  const goals = data?.goals.filter(goal => goal.name.toLocaleLowerCase('en-US').includes(query)) ?? []
  const newGoal = surface.canManage ? <Button variant="primary" href={url(`/experiments/goals/new${returnQuery}`)}>{C.newGoal}</Button> : null
  return <SurfaceShell adminRoute={surface.adminRoute} title={C.title}
    crumbs={null}
    actions={<>
      <div className="xp-tests-search">
        <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true"><circle cx="7" cy="7" r="4.5" /><path d="m10.5 10.5 3.5 3.5" /></svg>
        <SearchInput id="xp-goals-search" label={C.search} placeholder={C.search} value={search} onChange={event => setSearch(event.target.value)} />
      </div>
      {returnToTest ? <Button variant="quiet" href={url(`/experiments/${encodeURIComponent(returnToTest)}`)}>{C.backToTest}</Button> : null}{newGoal}
    </>}>
    <div className="xp-goals">
      {error ? <Banner tone="error" action={<Button size="sm" onClick={() => setAttempt(n => n + 1)}>{C.retry}</Button>}>{error}</Banner>
        : !data ? <ListSkeleton label={C.loading} action={surface.canManage || returnToTest ? 'menu' : 'none'} /> : !data.goals.length ? <EmptyState action={newGoal}>{C.empty}</EmptyState>
          : !goals.length ? <div className="xp-tests-no-matches"><p>{goalsNoMatches(search)}</p>
            <Button variant="quiet" size="sm" onClick={() => setSearch('')}>{C.clearSearch}</Button></div>
            : <div className="xp-tests-list">{goals.map(goal => {
              const count = usage.get(goal.id) ?? 0
              const kind = sourceFor(goal.source, surface.metricSources)?.kind
              const label = kind && Object.hasOwn(METRIC_KIND_LABELS, kind) ? METRIC_KIND_LABELS[kind] : undefined
              const href = url(`/experiments/goals/${encodeURIComponent(String(goal.id))}${returnQuery}`)
              const returnHref = returnToTest ? url(`/experiments/${encodeURIComponent(returnToTest)}?${new URLSearchParams({ goal: String(goal.id) })}`) : undefined
              const actions = [
                ...(returnHref ? [{ id: 'use', label: C.useGoal, tone: 'primary' as const }] : []),
                ...(surface.canManage && !count ? [{ id: 'delete', label: C.remove, tone: 'danger' as const }] : []),
              ]
              return <article className="xp-tests-row" key={`${typeof goal.id}:${goal.id}`}>
                <div className="xp-tests-row-main">
                  <div className="xp-tests-row-name"><a className="xp-tests-row-link" href={href}>{goal.name}</a>{label ? <span className="xp-tests-kind">{label[0]!.toUpperCase() + label.slice(1)}</span> : null}</div>
                  <div className="xp-tests-row-line"><span>{goal.direction === 'decrease' ? C.decrease : C.increase}</span><span aria-hidden="true">·</span><span>{count ? goalUsedBy(count) : C.unused}</span></div>
                </div>
                {actions.length ? <RowMenu label={`Actions for ${goal.name}`} actions={actions} onSelect={action => {
                  if (action.id === 'use' && returnHref) router.push(returnHref)
                  else if (action.id === 'delete') setDeleting(goal)
                }} /> : null}
              </article>
            })}</div>}
    </div>
    {deleting ? <DeleteGoalDialog goal={deleting} apiRoute={surface.apiRoute} onClose={() => setDeleting(undefined)}
      onDeleted={() => {
        setData(current => current && { ...current, goals: current.goals.filter(goal => goal.id !== deleting.id) })
        setDeleting(undefined)
      }} /> : null}
  </SurfaceShell>
}
