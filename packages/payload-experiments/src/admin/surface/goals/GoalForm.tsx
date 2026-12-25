'use client'
import { surfaceUrls } from '../../../testSurface/surfaceUrls.js'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useRouter } from 'next/navigation.js'
import { formatAdminURL } from 'payload/shared'
import type { SurfaceProps } from '../../../testSurface/surface/contracts.js'
import { GOALS_COPY as C, goalShowAll, largestValues } from '../../copy/goals.js'
import { metricSourceOptions, sourceFor } from '../../../testSurface/metricSource.model.js'
import { validateCappingType, validateCappingValue } from '../../../collections/metricValidation.js'
import { CLICK_KEY } from '../../../goals/key.js'
import { goalSourceLabel } from '../../../goals/sourceLabel.js'
import { goalSlug, goalUsage, goalUsageRows, visibleGoalUsage } from './goals.model.js'
import type { Goal, GoalUsageTest } from './goals.model.js'
import { GoalResponseError, goalPages, goalResponse } from './data.js'
import { SURFACE_COPY } from '../../../testSurface/copy/surface.js'
import { SurfaceShell } from '../SurfaceShell.js'
import { useXpStepNav } from '../useXpStepNav.js'
import { Button } from '../../../ui/Button.js'
import { TextInput, NumberInput } from '../../../ui/Inputs.js'
import { Select } from '../../../ui/Select.js'
import type { SelectOption } from '../../../ui/SelectControl.js'
import { Card } from '../../../ui/Card.js'
import { Skeleton, SkeletonBar } from '../../../ui/Skeleton.js'
import { Banner } from '../../../ui/Feedback.js'
import { statusLabel } from '../../../testSurface/labels.js'
import { SaveStatus } from '../../../testSurface/surface/readiness/SaveStatus.js'
import { sameTestValue } from '../../../testSurface/surface/testDocument.model.js'
import { DeleteGoalDialog } from './DeleteGoalDialog.js'
import '../../../ui/ui.css'
import './goals.css'

type Draft = Omit<Goal, 'id' | 'capping' | 'guardrailThreshold'> & {
  capType: '' | 'percentile' | 'absolute'; capValue: string; capValueEdited?: boolean; warningPercent: string; windowDays?: string
}
type FieldErrors = Partial<Record<keyof Draft, string>>
const fieldNames: Record<string, keyof Draft> = { name: 'name', slug: 'slug', source: 'source', direction: 'direction',
  attributionWindowHours: 'attributionWindowHours', minSampleSize: 'minSampleSize',
  'capping.type': 'capType', 'capping.value': 'capValue', guardrailThreshold: 'warningPercent' }
const empty = (): Draft => ({ name: '', slug: '', source: '', direction: 'increase', attributionWindowHours: 168,
  minSampleSize: 150, capType: '', capValue: '', warningPercent: '5' })
const HOURS_PER_DAY = 24

function awaitingFixedAmount(draft: Draft) {
  return draft.capType === 'absolute' && !draft.capValue.trim() && !draft.capValueEdited
}

function goalBody(draft: Draft, lockedGoal?: Goal) {
  const click = draft.source.startsWith('click:')
  const slug = lockedGoal?.slug ?? draft.slug
  return {
    name: draft.name, slug, source: lockedGoal?.source ?? (click ? `click:${slug}` : draft.source),
    direction: click ? 'increase' : draft.direction,
    attributionWindowHours: draft.windowDays === undefined ? draft.attributionWindowHours : Number(draft.windowDays) * HOURS_PER_DAY,
    minSampleSize: draft.minSampleSize,
    capping: { type: click ? null : draft.capType || null, value: click || !draft.capValue.trim() ? null : Number(draft.capValue) },
    guardrailThreshold: (draft.warningPercent.trim() === '' ? 5 : Number(draft.warningPercent)) / 100,
  }
}

export function GoalForm({ surface, id, returnToTest }: { surface: SurfaceProps; id?: string; returnToTest?: string }) {
  const router = useRouter()
  const base = surface.apiRoute.replace(/\/$/, '')
  const [draft, setDraft] = useState<Draft>(empty)
  const [goal, setGoal] = useState<Goal>()
  const [usageTests, setUsageTests] = useState<GoalUsageTest[]>([])
  const [showAllUsage, setShowAllUsage] = useState(false)
  const [usedBy, setUsedBy] = useState(0)
  // A new goal has nothing to load: its form renders at once, with no skeleton frame first.
  const [ready, setReady] = useState(id === undefined)
  const [loadError, setLoadError] = useState('')
  // A saved goal's name is unknown until it loads; no stand-in "Goal" title or crumb meanwhile.
  const nameLoading = id !== undefined && !goal && !loadError
  const title = goal?.name ?? (id === undefined ? C.newGoal : C.goal)
  // The same trail as the loading frame's crumbs and the Goals list: Tests › Goals › name.
  useXpStepNav([{ label: SURFACE_COPY.title, url: surfaceUrls.home(surface.adminRoute) },
    { label: SURFACE_COPY.goals, url: surfaceUrls.goals(surface.adminRoute, returnToTest ? { return: returnToTest } : undefined) }, ...nameLoading ? [] : [{ label: title }]])
  const [error, setError] = useState('')
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({})
  const [seenFieldErrors, setSeenFieldErrors] = useState(fieldErrors)
  const [advancedOpen, setAdvancedOpen] = useState(false)
  const [saving, setSaving] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle')
  const [slugEdited, setSlugEdited] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const inFlight = useRef(false)
  const persisted = useRef<Draft>(undefined)
  const queued = useRef<Draft>(undefined)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const existing = id !== undefined
  const listUrl = surfaceUrls.goals(surface.adminRoute, returnToTest ? { return: returnToTest } : undefined)
  useEffect(() => {
    const controller = new AbortController()
    setReady(id === undefined); setLoadError('')
    void (async () => {
      try {
        if (id !== undefined) {
          const [loaded, tests] = await Promise.all([
            fetch(`${base}/xp-metrics/${encodeURIComponent(id)}?depth=0`, { credentials: 'include', signal: controller.signal })
              .then(response => goalResponse(response, C.loadError, { notFound: C.notFound })) as Promise<Goal>,
            goalPages<GoalUsageTest>(base, 'xp-experiments', controller.signal),
          ])
          if (loaded.id == null) throw new Error(C.missing)
          if (controller.signal.aborted) return
          const defaultCap = sourceFor(loaded.source, surface.metricSources)?.kind === 'revenue'
            && loaded.capping?.type == null && loaded.capping?.value == null
          setGoal(loaded); setUsageTests(tests); setShowAllUsage(false); setUsedBy(goalUsage(tests).get(loaded.id) ?? 0)
          const loadedDraft: Draft = { ...empty(), ...loaded, capType: loaded.capping?.type ?? (defaultCap ? 'percentile' : ''), capValue: loaded.capping?.value == null ? defaultCap ? '0.99' : '' : String(loaded.capping.value),
            warningPercent: String(Number(((loaded.guardrailThreshold ?? 0.05) * 100).toPrecision(12))) }
          persisted.current = loadedDraft
          setDraft(loadedDraft)
        }
        if (!controller.signal.aborted) setReady(true)
      } catch (cause) { if (!controller.signal.aborted) setLoadError(cause instanceof Error ? cause.message : C.loadError) }
    })()
    return () => controller.abort()
  }, [base, id, attempt, surface.metricSources])
  const source = sourceFor(draft.source, surface.metricSources)
  const click = draft.source.startsWith('click:')
  // Keep the disclosure and its new field errors in the same commit.
  if (fieldErrors !== seenFieldErrors) {
    setSeenFieldErrors(fieldErrors)
    if (fieldErrors.slug || fieldErrors.capType || fieldErrors.capValue || fieldErrors.warningPercent) setAdvancedOpen(true)
  }
  const selectedSource = click ? 'click:' : draft.source
  const options: SelectOption[] = [{ value: '', label: C.chooseSource }, ...metricSourceOptions(surface.metricSources)]
  if (selectedSource && !source) options.push({ value: selectedSource, label: goalSourceLabel(selectedSource) })
  const capChoice = draft.capType === 'percentile' ? draft.capValue : draft.capType
  const capOptions: SelectOption[] = source?.kind === 'revenue' ? [] : [{ value: '', label: C.noCap }]
  capOptions.push(...['0.99', '0.95'].map(value => ({ value, label: largestValues(value) })))
  if (draft.capType === 'percentile' && capChoice && !capOptions.some(option => option.value === capChoice)) {
    capOptions.push({ value: capChoice, label: largestValues(capChoice) })
  }
  capOptions.push({ value: 'absolute', label: C.absolute })
  const hasUnsaved = !persisted.current || !sameTestValue(goalBody(persisted.current), goalBody(draft))
  const set = <K extends keyof Draft>(key: K, value: Draft[K]) => setDraft(current => ({ ...current, [key]: value }))
  const submit = useCallback(async function save(draft: Draft) {
    if (!ready || !surface.canManage || confirmDelete || existing && persisted.current === draft) return
    if (existing && awaitingFixedAmount(draft)) return
    if (inFlight.current) {
      if (existing) queued.current = draft
      return
    }
    const lockedGoal = usedBy ? goal : undefined
    const click = draft.source.startsWith('click:')
    const body = goalBody(draft, lockedGoal)
    const kind = sourceFor(draft.source, surface.metricSources)?.kind
    const typeError = validateCappingType(body.capping.type, body.capping.value, kind)
    const valueError = validateCappingValue(body.capping.value, body.capping.type)
    const days = draft.windowDays === undefined ? undefined : Number(draft.windowDays)
    const errors: FieldErrors = {
      ...(!draft.name.trim() ? { name: C.nameRequired } : {}),
      ...(!draft.slug || ((!existing || click) && !CLICK_KEY.test(draft.slug)) ? { slug: C.slugRule } : {}),
      ...(!draft.source ? { source: C.chooseSource } : {}),
      ...(days !== undefined && (!Number.isInteger(days) || days < 1 || !Number.isFinite(days * HOURS_PER_DAY)) ? { attributionWindowHours: C.windowError } : {}),
      ...(draft.minSampleSize == null || !Number.isFinite(draft.minSampleSize) || draft.minSampleSize < 1 ? { minSampleSize: C.minimumError } : {}),
      ...(typeError !== true ? { capType: typeError } : {}),
      ...(valueError !== true ? draft.capType === 'absolute' ? { capValue: C.fixedAmountError } : { capType: valueError } : {}),
      ...(!Number.isFinite(body.guardrailThreshold) || body.guardrailThreshold < 0 ? { warningPercent: C.thresholdError } : {}) }
    setFieldErrors(errors)
    setError('')
    if (Object.keys(errors).length) {
      setSaving('error')
      return
    }
    // Send only this editor's changes. Groups such as capping stay atomic.
    const baseline = existing && persisted.current ? goalBody(persisted.current, lockedGoal) : undefined
    const patch = baseline ? Object.fromEntries(Object.entries(body).filter(([key, value]) =>
      !sameTestValue(value, baseline[key as keyof typeof baseline]))) : body
    if (!Object.keys(patch).length) {
      persisted.current = draft
      setSaving('saved')
      return
    }
    inFlight.current = true; setSaving('saving')
    try {
      const response = await fetch(`${base}/xp-metrics${id === undefined ? '' : `/${encodeURIComponent(id)}`}`, {
        method: existing ? 'PATCH' : 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(patch),
      })
      const saved = await goalResponse(response, C.saveError, { notFound: C.notFound }) as { doc?: Goal }
      if (saved.doc?.id == null) throw new Error(C.saveError)
      if (existing) {
        persisted.current = draft
        setGoal(saved.doc)
        setSaving('saved')
      } else {
        router.push(returnToTest ? formatAdminURL({ adminRoute: surface.adminRoute,
          path: `/experiments/${encodeURIComponent(returnToTest)}?${new URLSearchParams({ goal: String(saved.doc.id) })}` }) : listUrl)
      }
    } catch (cause) {
      setError(cause instanceof GoalResponseError ? cause.message : C.saveError)
      if (cause instanceof GoalResponseError) setFieldErrors(Object.fromEntries(Object.entries(cause.fields).flatMap(([path, message]) => fieldNames[path] ? [[fieldNames[path], path === 'slug' ? C.duplicateSlug : message]] : [])))
      setSaving('error')
    } finally {
      inFlight.current = false
      // Blur commits can outlive this screen, including edits made during a PATCH.
      const next = queued.current
      queued.current = undefined
      if (next) await save(next)
    }
  }, [base, confirmDelete, existing, goal, id, listUrl, ready, returnToTest, router, surface.adminRoute, surface.canManage, surface.metricSources, usedBy])
  function select(next: Draft) {
    setDraft(next)
    if (existing) void submit(next)
  }
  const usage = goal ? goalUsageRows(usageTests, goal.id) : []
  return <SurfaceShell adminRoute={surface.adminRoute} title={title} loading={nameLoading}
    crumbs={[{ label: SURFACE_COPY.title, href: surfaceUrls.home(surface.adminRoute) },
      { label: C.title, href: listUrl }, nameLoading ? { label: '', loading: true } : { label: title }]}>
    <div className="xp-goals">
      {loadError ? <Banner tone="error" action={<Button size="sm" onClick={() => setAttempt(n => n + 1)}>{C.retry}</Button>}>{loadError}</Banner>
        : !ready ? <GoalFormSkeleton label={C.loading} /> : <form className="xp-goal-form" noValidate
          onBlur={event => { if (existing && event.target instanceof HTMLInputElement) void submit(draft) }}
          onSubmit={event => { event.preventDefault(); void submit(draft) }}>
          {usage.length ? <Card className="xp-goal-usage" id="xp-goal-usage">
            <h2>{C.usedBy}</h2>
            <ul>{visibleGoalUsage(usage, showAllUsage).map(test => <li key={test.id}>
              <a href={formatAdminURL({ adminRoute: surface.adminRoute, path: `/experiments/${encodeURIComponent(String(test.id))}` })}>{test.name}</a>
              <span className="xp-goal-usage-roles">{[...test.roles, ...test.status ? [statusLabel(test.status)] : []].join(' · ')}</span>
            </li>)}</ul>
            {usage.length > 5 ? <Button type="button" variant="link" aria-expanded={showAllUsage} aria-controls="xp-goal-usage" onClick={() => setShowAllUsage(value => !value)}>
              {showAllUsage ? C.showLess : goalShowAll(usage.length)}
            </Button> : null}
          </Card> : null}
          {error ? <Banner tone="error" action={existing && !Object.keys(fieldErrors).length ? <Button size="sm" onClick={() => void submit(draft)}>{C.retry}</Button> : undefined}>{error}</Banner> : null}
          <Card className="xp-goal-card">
            <h2>{C.fields}</h2>
            <fieldset disabled={(!existing && saving === 'saving') || !surface.canManage}>
              <TextInput id="xp-goal-name" label={C.name} required value={draft.name} error={fieldErrors.name} onChange={event => {
                const name = event.currentTarget.value
                setDraft(current => ({ ...current, name, ...(!existing && !slugEdited ? { slug: goalSlug(name) } : {}) }))
                if (!existing && !slugEdited && fieldErrors.slug) setFieldErrors(current => ({ ...current, slug: goalSlug(name) ? undefined : C.slugRule }))
              }} />
              <Select id="xp-goal-source" label={C.source} required value={selectedSource} options={options} disabled={usedBy > 0} help={usedBy ? C.sourceLocked : undefined} error={fieldErrors.source} onChange={event => {
                const sourceId = event.currentTarget.value
                const revenue = sourceFor(sourceId, surface.metricSources)?.kind === 'revenue'
                select({ ...draft, source: sourceId, capType: revenue ? 'percentile' : '', capValue: revenue ? '0.99' : '' })
              }} />
              {!click ? <Select id="xp-goal-direction" label={C.direction} value={draft.direction} error={fieldErrors.direction} onChange={event => select({ ...draft, direction: event.currentTarget.value === 'decrease' ? 'decrease' : 'increase' })}>
                <option value="increase">{C.more}</option><option value="decrease">{C.less}</option>
              </Select> : null}
              <NumberInput id="xp-goal-window" label={C.window} required min="1" step="1"
                value={draft.windowDays ?? (draft.attributionWindowHours == null ? ''
                  : draft.attributionWindowHours % HOURS_PER_DAY === 0 ? draft.attributionWindowHours / HOURS_PER_DAY
                    : (draft.attributionWindowHours / HOURS_PER_DAY).toFixed(1))}
                error={fieldErrors.attributionWindowHours} onChange={event => set('windowDays', event.currentTarget.value)} />
              <NumberInput id="xp-goal-minimum" label={C.minimum} required min="1" step="any" value={draft.minSampleSize ?? ''} error={fieldErrors.minSampleSize}
                onChange={event => set('minSampleSize', event.currentTarget.value === '' ? null : Number(event.currentTarget.value))} />
              <details className="xp-goal-advanced" open={advancedOpen} onToggle={event => setAdvancedOpen(event.currentTarget.open)}><summary>{C.advanced}</summary>
                <div className="xp-goal-advanced-fields">
                  <TextInput id="xp-goal-slug" label={C.slug} required value={draft.slug} readOnly={existing} help={existing ? C.slugLocked : undefined}
                    error={fieldErrors.slug} onChange={event => {
                      if (existing) return
                      setSlugEdited(true)
                      set('slug', event.currentTarget.value)
                    }} />
                  {click ? null : <fieldset aria-labelledby="xp-goal-capping-heading">
                    <h3 id="xp-goal-capping-heading">{C.capping}</h3>
                    <Select id="xp-goal-cap-type" label={C.capType} value={capChoice} options={capOptions}
                      disabled={!!source && source.kind !== 'revenue'} error={fieldErrors.capType ?? (draft.capType !== 'absolute' ? fieldErrors.capValue : undefined)}
                      onChange={event => {
                        const value = event.currentTarget.value
                        const next: Draft = { ...draft, capType: value === '' || value === 'absolute' ? value : 'percentile',
                          capValue: value === 'absolute' ? '' : value, capValueEdited: false }
                        if (value === 'absolute') setDraft(next)
                        else select(next)
                      }} />
                    {draft.capType === 'absolute' ? <NumberInput id="xp-goal-cap-value" label={C.capValue} step="any" min="0" value={draft.capValue}
                      error={existing && awaitingFixedAmount(draft) ? undefined : fieldErrors.capValue} onChange={event => {
                        const capValue = event.currentTarget.value
                        setDraft(current => ({ ...current, capValue, capValueEdited: true }))
                      }} /> : null}
                  </fieldset>}
                  <NumberInput id="xp-goal-threshold" label={C.threshold} min="0" step="any" value={draft.warningPercent} error={fieldErrors.warningPercent}
                    onInvalid={() => setFieldErrors(current => ({ ...current, warningPercent: C.thresholdError }))} onChange={event => set('warningPercent', event.currentTarget.value)} />
                </div>
              </details>
            </fieldset>
            {/* A goal in use can't be deleted: the button is left out and one quiet line says why. */}
            {existing && usedBy ? <p className="xp-ui-help" id="xp-goal-used">{C.deleteLockedStart}<a href="#xp-goal-usage">{C.thoseTests}</a>{C.deleteLockedEnd}</p>
              : <div className="xp-ui-button-group">
                {existing ? <Button variant="danger" disabled={saving === 'saving' || !surface.canManage}
                  onClick={event => { event.currentTarget.focus(); setConfirmDelete(true) }}>{C.remove}</Button>
                  : <Button variant="primary" type="submit" disabled={saving === 'saving' || !surface.canManage} busy={saving === 'saving'}>{saving === 'saving' ? C.saving : C.createGoal}</Button>}
              </div>}
          </Card>
          {existing && surface.canManage ? <div className="xp-goal-save">
            <SaveStatus save={{ saving, hasUnsaved, stale: false, errors: {} }} />
          </div> : null}
        </form>}
      {confirmDelete && goal ? <DeleteGoalDialog goal={goal} apiRoute={base} onClose={() => setConfirmDelete(false)}
        onDeleted={() => router.push(listUrl)} /> : null}
    </div>
  </SurfaceShell>
}

const FIELD_LABEL_WIDTHS = ['5rem', '7rem', '9rem', '8rem'] as const
/** The goal form while it loads: the Fields card with a label and a box for each of its first fields. */
function GoalFormSkeleton({ label }: { label: string }) {
  return <Skeleton label={label} className="xp-goal-form">
    <div className="xp-ui-card xp-goal-card"><SkeletonBar size="title" width="6rem" />
      {FIELD_LABEL_WIDTHS.map(width => <div className="xp-ui-skeleton-field" key={width}><SkeletonBar size="body" width={width} /><SkeletonBar size="field" /></div>)}
    </div>
  </Skeleton>
}
