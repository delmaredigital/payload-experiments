'use client'

import { useEffect, useLayoutEffect, useId, useMemo, useRef, useState } from 'react'
import { Button } from '../../../ui/Button.js'
import { Select, TextInput } from '../../../ui/Inputs.js'
import { StatusChip } from '../../../ui/StatusChip.js'
import type { CohortRule } from '../../../cohorts/rule.js'
import type { DocId } from '../../../types/contracts.js'
import type { CohortSourceOption } from '../../../types/endpoints.js'
import { createApi } from '../../api.js'
import { COHORT_COPY, COHORT_EDITOR as C, cohortGrowth, cohortRoundCount, cohortRoundLabel, cohortRuleSummary, cohortSizeLabel, latestCohortRound } from '../../copy/cohorts.js'
import { TEST_PAGE } from '../../copy/testPage.js'
import { PAGE_COPY } from '../../copy/pages.js'
import { cohortSize, selectedCohortRound } from '../../review/cohortEstimate.js'
import type { SectionProps } from '../contracts.js'
import { FieldErrors, SavedValueChanged, useFieldDraft } from './fields.js'
import '../pagePicker/pagePicker.css'

export const EMPTY_COHORT_RULE: CohortRule = { kind: 'cohort', experiment: '', phase: 'latest', arms: [], include: true }

export function CohortRuleEditor({ test, surface, index, pending = false, draftId, saved, sourceFor, onSource, onSave, onRemove, onDiscard }: SectionProps & {
  index: number
  pending?: boolean
  draftId: string
  saved: CohortRule
  sourceFor: (id: string) => CohortSourceOption | undefined
  onSource: (source: CohortSourceOption) => void
  onSave: (rule: CohortRule) => boolean
  onRemove: () => void
  onDiscard?: () => void
}) {
  const id = useId()
  const savedValue = JSON.stringify(saved)
  const edit = useFieldDraft(test, draftId, C.draftLabel, savedValue)
  const { trackDraft, mountDraft } = test
  useLayoutEffect(() => {
    if (!pending || !mountDraft) return
    const key = `${draftId}:pending`
    const unmount = mountDraft(key)
    trackDraft(key, { label: C.draftLabel, base: '', value: savedValue })
    return () => { trackDraft(key, null); unmount?.() }
  }, [pending, draftId, mountDraft, trackDraft, savedValue])
  const rule = JSON.parse(edit.value) as CohortRule
  const source = sourceFor(rule.experiment)
  const round = selectedCohortRound(source, rule.phase)
  const open = round != null && (round.closedAt == null || Date.parse(round.closedAt) > Date.now())
  const live = source && ['running', 'paused', 'scheduled'].includes(source.status) && round?.endedAt === null
  const size = cohortSize(rule, source)
  const locked = Boolean(test.stale || test.statusReadPending || test.saving === 'saving' || edit.saving)
  const needsChoice = !edit.saving && (edit.conflict || edit.retry)
  const disabled = locked || needsChoice
  const update = (next: CohortRule) => {
    const value = JSON.stringify(next)
    if (value === savedValue && !edit.retry) { edit.discard(); return }
    edit.change(value)
    if (next.experiment && next.arms.length) edit.submit(() => onSave(next))
  }

  return <div className="xp-targeting-row xp-cohort-row" id={pending ? undefined : `xp-targeting-${index}`} tabIndex={-1}>
    <CohortSourceCombobox apiRoute={surface.apiRoute} exclude={test.doc!.id} value={source} disabled={disabled} focusOnMount={pending}
      onChoose={choice => {
        onSource(choice)
        if (rule.experiment !== String(choice.id)) update({ ...EMPTY_COHORT_RULE, experiment: String(choice.id), include: rule.include })
      }} />
    <Select label={C.round} id={`${id}-round`} value={rule.phase} disabled={disabled || !source}
      onChange={event => update({ ...rule, phase: event.target.value === 'latest' ? 'latest' : Number(event.target.value), arms: [], goal: undefined })}>
      <option value="latest">{source?.rounds[0] ? latestCohortRound(source.rounds[0].phase) : C.chooseTestFirst}</option>
      {rule.phase !== 'latest' && !round ? <option value={rule.phase}>{C.round} {rule.phase}</option> : null}
      {source?.rounds.flatMap(item => item.phase == null || item.startedAt == null ? [] : [<option value={item.phase} key={item.phase}>{cohortRoundLabel({ ...item, phase: item.phase, startedAt: item.startedAt }, surface.timeZone || undefined)}</option>])}
    </Select>
    <fieldset className="xp-cohort-options" disabled={disabled || !round} aria-describedby={!rule.arms.length ? `${id}-versions-error` : undefined}>
      <legend>{C.versions}</legend>
      <div className="xp-ui-button-group">
        {round?.arms.map(({ key, label }) => <Button key={key} size="sm" aria-pressed={rule.arms.includes(key)} onClick={() => update({
          ...rule, arms: rule.arms.includes(key) ? rule.arms.filter(arm => arm !== key) : [...rule.arms, key],
        })}>{label}</Button>)}
      </div>
      {!rule.arms.length ? <p id={`${id}-versions-error`} className="xp-field-error" role="alert">{COHORT_COPY.arms}</p> : null}
    </fieldset>
    <Select label={C.outcome} id={`${id}-outcome`} value={rule.goal?.metricId ?? ''} disabled={disabled || !round}
      onChange={event => {
        const metricId = event.target.value
        update({ ...rule, goal: metricId ? { metricId, completed: true } : undefined })
      }}>
      <option value="">{C.any}</option>
      {rule.goal && !round?.goals.some(goal => String(goal.metricId) === rule.goal?.metricId) ? <option value={rule.goal.metricId}>{COHORT_COPY.goal}</option> : null}
      {round?.goals.map(goal => <option key={goal.metricId} value={goal.metricId}>{goal.name}</option>)}
    </Select>
    {rule.goal ? <div>
      <div className="xp-ui-button-group" role="group" aria-label={C.outcome}>
        <Button size="sm" disabled={disabled || !round} aria-pressed={rule.goal.completed}
          onClick={() => update({ ...rule, goal: { metricId: rule.goal!.metricId, completed: true } })}>{C.completed}</Button>
        <Button size="sm" disabled={disabled || !round || open} aria-pressed={!rule.goal.completed}
          aria-describedby={open ? `${id}-open` : undefined}
          onClick={() => update({ ...rule, goal: { metricId: rule.goal!.metricId, completed: false } })}>{C.notCompleted}</Button>
      </div>
      {open ? <p id={`${id}-open`} className="xp-ui-help">{COHORT_COPY.open}</p> : null}
    </div> : null}
    <div className="xp-ui-button-group" role="group" aria-label={C.participation}>
      <Button size="sm" disabled={disabled} aria-pressed={rule.include} onClick={() => update({ ...rule, include: true })}>{C.include}</Button>
      <Button size="sm" disabled={disabled} aria-pressed={!rule.include} onClick={() => update({ ...rule, include: false })}>{C.exclude}</Button>
    </div>
    {source ? <div aria-live="polite">
      {size !== undefined ? <p>{cohortSizeLabel(size, rule.include)}</p>
        : !round?.estimate || rule.arms.length ? <p>{C.noEstimate}</p> : null}
      {live ? <p className="xp-ui-help">{cohortGrowth(source.name)}</p> : null}
    </div> : null}
    {needsChoice ? <SavedValueChanged id={`${id}-draft-choice`} value={saved.experiment ? cohortRuleSummary(saved) : ''}
      conflict={edit.conflict} announce={0}
      onKeep={!locked && rule.arms.length && rule.experiment ? () => edit.submit(() => onSave(rule)) : undefined}
      onDiscard={() => { edit.discard(); onDiscard?.() }} /> : null}
    {!pending || edit.retry ? <FieldErrors test={test} path={`targeting.${index}`} /> : null}
    <div className="xp-ui-button-group"><Button size="sm" variant="link" disabled={test.saving === 'saving' || edit.saving} onClick={() => { edit.discard(); onRemove() }}>{TEST_PAGE.removeRule}</Button></div>
  </div>
}

/** Match the page picker’s focus, keyboard and result feedback in the shared popup. */
function CohortSourceCombobox({ apiRoute, exclude, value, disabled, focusOnMount, onChoose }: {
  apiRoute: string; exclude: DocId; value?: CohortSourceOption; disabled: boolean; focusOnMount: boolean; onChoose: (source: CohortSourceOption) => void
}) {
  const id = useId()
  const root = useRef<HTMLDivElement>(null)
  const api = useMemo(() => createApi(apiRoute), [apiRoute])
  const [open, setOpen] = useState(false)
  const [search, setSearch] = useState('')
  const [active, setActive] = useState(-1)
  const [retry, setRetry] = useState(0)
  const [settled, setSettled] = useState<{ query: string; retry: number; rows?: CohortSourceOption[] }>()
  const shown = open && !disabled
  const query = search.trim()
  const result = settled?.query === query && settled.retry === retry ? settled : undefined
  const rows = result?.rows ?? []
  const activeId = active >= 0 && active < rows.length ? `${id}-option-${active}` : undefined
  useEffect(() => {
    if (focusOnMount) root.current?.querySelector('input')?.focus()
  }, [focusOnMount])
  useEffect(() => {
    if (!shown) return
    const controller = new AbortController()
    const timer = setTimeout(async () => {
      const response = await api.cohortSources(query, exclude, controller.signal)
      if (!controller.signal.aborted) setSettled({ query, retry, rows: response.ok && Array.isArray(response.data?.docs) ? response.data.docs : undefined })
    }, query ? 250 : 0)
    return () => { clearTimeout(timer); controller.abort() }
  }, [shown, api, query, exclude, retry])
  useEffect(() => {
    if (shown && activeId) root.current?.ownerDocument.getElementById(activeId)?.scrollIntoView?.({ block: 'nearest' })
  }, [shown, activeId])
  const show = (text = '') => { if (!disabled && !open) { setSearch(text); setActive(-1); setRetry(count => count + 1); setOpen(true) } }
  const close = () => { setOpen(false); setActive(-1) }
  const choose = (row: CohortSourceOption) => { if (!disabled) { onChoose(row); close(); root.current?.querySelector('input')?.focus() } }
  return <div ref={root} className="xp-page-combobox" onBlur={event => {
    if (!event.currentTarget.contains(event.relatedTarget as Node | null)) close()
  }}>
    <TextInput id={id} label={C.test} role="combobox" aria-autocomplete="list" aria-expanded={shown} disabled={disabled}
      aria-controls={shown ? `${id}-list` : undefined} aria-activedescendant={shown ? activeId : undefined}
      autoComplete="off" maxLength={100} value={shown ? search : value?.name ?? ''} placeholder={C.search}
      onClick={() => show()} onPaste={event => { if (!open) { event.preventDefault(); show(event.clipboardData.getData('text/plain').slice(0, 100)) } }}
      onChange={event => {
        if (!open) show(event.currentTarget.value)
        else { setSearch(event.currentTarget.value); setActive(-1) }
      }}
      onKeyDown={event => {
        if (event.key === 'Escape' && shown) { event.preventDefault(); event.stopPropagation(); close(); return }
        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
          event.preventDefault()
          if (!shown) { show(); return }
          if (rows.length) setActive(event.key === 'ArrowDown' ? Math.min(active + 1, rows.length - 1) : active < 0 ? rows.length - 1 : Math.max(0, active - 1))
        } else if (shown && activeId && (event.key === 'Home' || event.key === 'End')) {
          event.preventDefault(); setActive(event.key === 'Home' ? 0 : rows.length - 1)
        } else if (shown && activeId && event.key === 'Enter' && !event.nativeEvent.isComposing && event.nativeEvent.keyCode !== 229) {
          event.preventDefault(); choose(rows[active]!)
        } else if (!shown && event.key.length === 1 && !event.altKey && !event.ctrlKey && !event.metaKey) {
          event.preventDefault(); show(event.key)
        }
      }} />
    {shown ? <div className="xp-page-combobox-popup"><div className="xp-page-results" aria-busy={!result}>
      <div id={`${id}-list`} role="listbox" aria-label={C.test}>
        {rows.map((row, index) => <div key={row.id} id={`${id}-option-${index}`} role="option" aria-selected={row.id === value?.id}
          data-active={index === active || undefined} className="xp-page-option"
          onMouseDown={event => event.preventDefault()} onClick={() => choose(row)}>
          <span className="xp-page-option-main">{row.name}</span>
          <StatusChip status={row.status} />
          {row.rounds.every(round => round.phase != null) ? <span className="xp-page-option-detail">{cohortRoundCount(row.rounds.length)}</span> : null}
        </div>)}
      </div>
      {!result ? <p className="xp-page-message" role="status">{C.loading}</p>
        : !result.rows ? <div className="xp-page-message xp-ui-button-group" role="alert"><span>{C.searchError}</span>
          <Button size="sm" onClick={() => { root.current?.querySelector('input')?.focus(); setRetry(count => count + 1) }}>{PAGE_COPY.retry}</Button>
        </div> : !rows.length ? <p className="xp-page-message" role="status">{query ? C.noMatches : C.empty}</p> : null}
    </div></div> : null}
  </div>
}
