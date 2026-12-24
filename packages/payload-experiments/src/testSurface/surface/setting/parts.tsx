'use client'

import { useId, useState } from 'react'
import { Checkbox, Textarea, TextInput, NumberInput, Select } from '../../../ui/Inputs.js'
import { EDITABLE_BY_STATUS, isEditable } from '../../../collections/experiments/editability.js'
import type { ParamField } from '../../../types/contracts.js'
import { coerceParam, paramIssue, paramsForArm, setParam } from '../../arms/params.model.js'
import { SETTING_COPY } from '../../copy/setting.js'
import { LOCKED_MESSAGES } from '../../copy/common.js'
import { lockedReason } from '../../lockedNotice.model.js'
import { holdoutContent } from '../../copy/audience.js'
import { actionGroupLabel } from '../../actions/actions.model.js'
import type { KindParts, SectionProps } from '../contracts.js'
import { SavedValueChanged, useDraftAnnouncement, useFieldDraft } from '../test/fields.js'
import { bindSetting, displayParam, paramCheckMessage, paramControl } from './setting.model.js'
import './setting.css'

function Binding({ test, surface }: SectionProps) {
  const id = useId()
  const doc = test.doc
  if (!doc) return null
  const point = surface.flagPoints.find(point => point.id === doc.flagPoint)
  const editable = surface.canManage && isEditable(doc.status, 'flagPoint')
  const description = point?.description?.trim() !== point?.label.trim() ? point?.description?.trim() : undefined
  return <div className="xp-setting-binding">
    {editable ? <Select id={id} label={SETTING_COPY.setting} value={point?.id ?? ''} aria-describedby={description ? `${id}-description` : undefined} onChange={event => {
        const current = test.doc
        if (!current || !surface.canManage || !isEditable(current.status, 'flagPoint') || event.target.value === current.flagPoint) return
        const next = surface.flagPoints.find(point => point.id === event.target.value)
        if (!next) return
        test.stage({ flagPoint: next.id, arms: bindSetting(current.arms, next) })
        void test.commit()
      }}>
        {!point ? <option value="">{SETTING_COPY.choose}</option> : null}
        {surface.flagPoints.map(point => <option key={point.id} value={point.id}>{point.label}</option>)}
      </Select> : doc.name.trim() !== point?.label.trim() ? <p><strong>{point?.label ?? SETTING_COPY.choose}</strong></p> : null}
    {!editable && doc.flagPoint ? <p className="xp-ui-help">{LOCKED_MESSAGES.creation}</p> : null}
    {description ? <p id={`${id}-description`}>{description}</p> : null}
    {test.errors.flagPoint ? <p role="alert">{test.errors.flagPoint}</p> : null}
  </div>
}

type ValueProps = SectionProps & { armIndex: number; paramKey: string; field: ParamField }

function Parameter({ test, surface, armIndex, paramKey, field }: ValueProps) {
  const id = useId()
  const [touched, setTouched] = useState(false)
  const doc = test.doc
  const arm = doc?.arms[armIndex]
  const point = surface.flagPoints.find(point => point.id === doc?.flagPoint)
  const persisted = arm && paramsForArm(arm, point)[paramKey]
  const saved = typeof persisted === 'string' || typeof persisted === 'number' ? String(persisted) : ''
  // Only the edited scalar stays local; the complete group is rebuilt on commit.
  const draft = useFieldDraft(test, `params:${doc?.flagPoint}:${arm?.key}:${paramKey}`, field.label, saved)
  const [announcement, announce] = useDraftAnnouncement()
  if (!doc || !arm) return null
  const value = draft.dirty ? draft.value : persisted
  const path = `arms.${armIndex}.params.${paramKey}`
  const editable = surface.canManage && isEditable(doc.status, 'arms')
  const reason = lockedReason(doc.status, 'arms', EDITABLE_BY_STATUS)
  const failed = test.preflight?.checks.find(check => check.code === 'flag-params-invalid' && !check.ok)
  const error = test.errors[path] ?? test.errors[`arms.${armIndex}.params`]
  const preflightIssue = paramCheckMessage(failed?.detail, arm.key, paramKey, field)
  const issue = error ?? (touched || preflightIssue ? paramIssue(field, draft.dirty ? coerceParam(field, value) : value) : null) ?? preflightIssue

  const save = (next: unknown) => {
    const current = test.doc
    const currentArm = current?.arms[armIndex]
    if (!current || currentArm?.kind !== 'variant' || currentArm.key !== arm.key || !surface.canManage ||
      !isEditable(current.status, 'arms') || current.flagPoint !== point?.id) return false
    setTouched(true)
    const arms = current.arms.map((item, index) => index === armIndex
      ? { ...item, params: setParam(paramsForArm(item, point), paramKey, field, next) } : item)
    if (!test.stage({ arms })) return false
    void test.commit()
    return true
  }
  const commit = (confirmed = false) => {
    if (!draft.dirty || draft.saving) return
    if (!editable || test.stale || (draft.conflict || draft.retry) && !confirmed) { announce(); return }
    if (draft.value === saved) draft.discard()
    else draft.submit(() => save(draft.value))
  }
  const control = paramControl(field)
  const shared = { id, label: field.label, required: field.required }
  const inlineError = issue ? <p id={`${id}-error`} role="alert">{issue}</p> : null
  const editDraft = (value: string) => { if (!editable || test.stale || draft.saving) return; setTouched(true); draft.change(value) }
  const text = typeof value === 'string' ? value : ''
  const readOnly = !editable || test.stale || draft.saving
  const conflictId = draft.dirty && !draft.saving && (draft.conflict || draft.retry || !editable) ? `${id}-new-value` : undefined
  const draftInput = { readOnly, 'aria-describedby': conflictId }
  return <div className="xp-setting-parameter" onBlur={event => { if (event.target.matches('input, textarea')) commit() }} onKeyDown={event => {
    if (event.key === 'Enter' && !event.nativeEvent.isComposing && (conflictId || (event.target as Element).matches('input[type="text"], input[type="number"]'))) {
      if ((event.target as Element).matches('input, textarea')) { event.preventDefault(); commit() }
    }
    if (event.key === 'Escape' && draft.dirty && !draft.saving) { event.preventDefault(); event.stopPropagation(); draft.discard() }
  }}>
    {arm.kind === 'control' || !editable && !draft.dirty ? <div>
      <span>{field.label}</span>
      <p className="xp-setting-value">{displayParam(field, value)}</p>
      </div> : control === 'checkbox' ? <Checkbox {...shared} error={issue ?? undefined} name={id} checked={value === true} help={displayParam(field, value)}
      onChange={event => save(event.target.checked)} />
      : control === 'segmented' ? <fieldset aria-describedby={issue ? `${id}-error` : undefined}>
        <legend>{field.label}</legend>
        <div className="xp-setting-segments">{field.options?.map(option => <label key={option.value}>
          <input type="radio" name={id} value={option.value} checked={value === option.value} required={field.required}
            onChange={() => save(option.value)} />
          <span>{option.label}</span>
        </label>)}</div>
      </fieldset>
      : control === 'select' ? <Select id={id} label={field.label} value={text} required={field.required}
        error={issue ?? undefined} onChange={event => save(event.target.value)}>
        <option value="">{SETTING_COPY.empty}</option>
        {field.options?.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
      </Select>
      : control === 'number' ? <NumberInput {...draftInput} id={id} label={field.label} min={field.min} max={field.max}
        step="any" required={field.required} value={typeof value === 'number' && Number.isFinite(value) || typeof value === 'string' ? value : ''}
        error={issue ?? undefined} onChange={event => editDraft(event.target.value)} />
      : control === 'textarea' ? <Textarea {...shared} {...draftInput} error={issue ?? undefined} value={text} onChange={event => editDraft(event.target.value)} />
      : <TextInput {...shared} {...draftInput} error={issue ?? undefined} value={text} onChange={event => editDraft(event.target.value)} />}
    {conflictId ? <SavedValueChanged id={conflictId} value={saved} reason={reason} showReason={false} conflict={draft.conflict} announce={announcement}
      onKeep={editable && !test.stale ? () => commit(true) : undefined} onDiscard={draft.discard} /> : null}
    {arm.kind === 'control' || !editable || control === 'segmented' ? inlineError : null}
  </div>
}

function VersionContent({ test, surface, armIndex }: SectionProps & { armIndex: number }) {
  const doc = test.doc
  const arm = doc?.arms[armIndex]
  if (!doc || !arm) return null
  if (arm.kind === 'holdout') return <span className="xp-content-chip">{holdoutContent(actionGroupLabel('control', test.doc?.arms.find(arm => arm.key === 'control')?.label))}</span>
  const point = surface.flagPoints.find(point => point.id === doc.flagPoint)
  if (!point) return <p>{SETTING_COPY.choose}</p>
  const values = paramsForArm(arm, point)
  const entries = Object.entries(point.params)
  const ready = entries.every(([key, field]) => !paramIssue(field, values[key]))
  const current = entries.length > 0 && entries.every(([key]) => values[key] === point.effectiveDefaults[key])
  return <div className="xp-setting-values">
    {current ? <span className="xp-content-chip">{SETTING_COPY.current}</span> : isEditable(doc.status, 'arms') ? <span className={`xp-content-chip ${ready ? 'xp-content-ready' : 'xp-content-empty'}`}>{ready ? SETTING_COPY.valuesReady : SETTING_COPY.setValues}</span> : null}
    {entries.map(([key, field]) =>
    <Parameter key={`${doc.id}:${point.id}:${arm.key}:${key}`} test={test} surface={surface} armIndex={armIndex} paramKey={key} field={field} />)}</div>
}

export const settingParts: KindParts = { Binding, VersionContent }
