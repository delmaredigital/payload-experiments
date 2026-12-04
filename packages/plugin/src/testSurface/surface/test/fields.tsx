'use client'
import { useId, useLayoutEffect, useRef, useState } from 'react'
import { TextInput, NumberInput, Textarea, Select, CheckboxList as UICheckboxList } from '../../../ui/Inputs.js'
import { Button } from '../../../ui/Button.js'
import { Banner } from '../../../ui/Feedback.js'
import type { FieldDraft } from '../useTestDocument.js'
import { TEST_PAGE as C } from '../../copy/testPage.js'
import type { ReactNode } from 'react'
import { EDITABLE_BY_STATUS } from '../../../collections/experiments/editability.js'
import { lockedReason } from '../../lockedNotice.model.js'
import type { SectionProps, TestDocApi } from '../contracts.js'
import type { EditableField } from '../../../types/admin.js'
import type { TestDocumentPatch } from '../testDocument.model.js'

export function reasonFor(test: TestDocApi, field: string): string | null {
  return test.doc ? lockedReason(test.doc.status, field, EDITABLE_BY_STATUS, test.doc.startedAt) : null
}
export function save(test: TestDocApi, field: EditableField, patch: () => TestDocumentPatch) {
  if (!test.doc || reasonFor(test, field) || !test.stage(patch())) return false
  void test.commit()
  return true
}
export function FieldErrors({ test, path, exact = false }: { test: TestDocApi; path: string; exact?: boolean }) {
  return <>{Object.entries(test.errors).filter(([key]) => key === path || !exact && key.startsWith(`${path}.`))
    .map(([key, message]) => <p className="xp-field-error" role="alert" key={key}>{message}</p>)}</>
}
export function ReadOnly({ label, value, labelAction, hideLabel }: { label: string; value: ReactNode; labelAction?: ReactNode; hideLabel?: boolean }) {
  return <div className="xp-read-only">{!hideLabel ? <div className="xp-ui-field-label"><strong>{label}</strong>{labelAction}</div> : null}<p>{value}</p></div>
}

export function useFieldDraft(test: TestDocApi, key: string, label: string, saved: string, scope?: string) {
  const { mountDraft, submitDraft, trackDraft } = test
  const [localEdit, setLocalEdit] = useState<FieldDraft | null>(null)
  const edit = mountDraft ? test.fieldDrafts?.[key] : localEdit
  const conflict = Boolean(edit && !edit.saving && (edit.scope !== scope || edit.base !== saved && edit.value !== saved))
  useLayoutEffect(() => mountDraft?.(key), [key, mountDraft])
  const update = (draft: FieldDraft | null) => mountDraft ? trackDraft(key, draft) : setLocalEdit(draft)
  return {
    value: edit?.value ?? saved,
    dirty: Boolean(edit),
    saving: Boolean(edit?.saving),
    retry: Boolean(edit?.retry),
    conflict,
    change(value: string) {
      update(value === saved && !conflict ? null : { label, base: edit?.base ?? saved, scope: edit ? edit.scope : scope, value })
    },
    submit(save: () => boolean | void) {
      if (submitDraft) submitDraft(key, save)
      else if (save() !== false) update(null)
    },
    discard() { update(null) },
  }
}

export function SavedValueChanged({ id, value, reason, showReason = true, conflict, announce, onKeep, onDiscard }: {
  id: string; value: string; reason?: string | null; showReason?: boolean; conflict: boolean; announce: number; onKeep?: () => void; onDiscard: () => void
}) {
  return <div id={id} className="xp-field-draft-notice">
    <Banner tone="error" action={<div className="xp-ui-button-group">
      {onKeep ? <Button size="sm" onClick={onKeep}>{conflict ? C.keepEdit : C.retryEdit}</Button> : null}
      <Button size="sm" variant="quiet" onClick={onDiscard}>{C.useSavedValue}</Button>
    </div>}>
      <span key={announce}>{reason ? showReason ? reason : null : conflict ? C.savedValueChanged : null}{' '}{onKeep && conflict ? C.conflictChoice : C.draftNotSaved}{' '}
        {C.savedValue} <strong>{value || C.emptyValue}</strong></span>
    </Banner>
  </div>
}

/** Announce the existing choices again when blur or Enter cannot commit. */
export function useDraftAnnouncement() {
  const [announcement, setAnnouncement] = useState(0)
  return [announcement, () => setAnnouncement(count => count + 1)] as const
}

/** Local typing is intentionally separate from staging: build the current group on commit. */
export function TextEdit({ test, label, draftKey = label, value, preview, onCommit, reason, multiline, placeholder, type = 'text', min, max, required, onDraft, scope, isValid, invalidMessage, hideLabel = false, disabled = false, help }: {
  test: TestDocApi; label: string; draftKey?: string; value: string | number; onCommit: (value: string) => boolean | void; reason?: string | null
  onDraft?: (value: string | null) => void; scope?: string; preview?: number; multiline?: boolean; placeholder?: string; type?: 'text' | 'number'; min?: number; max?: number; required?: boolean
  isValid?: (value: string) => boolean; invalidMessage?: string; hideLabel?: boolean; disabled?: boolean; help?: string
}) {
  const id = useId()
  const edit = useFieldDraft(test, draftKey, label, String(value), scope)
  const [announcement, announce] = useDraftAnnouncement()
  const [error, setError] = useState<string | null>(null)
  if (error && !edit.dirty) setError(null)
  const discard = () => { edit.discard(); onDraft?.(null); setError(null) }
  const locked = Boolean(reason || disabled)
  const choice = edit.dirty && !edit.saving && (edit.conflict || edit.retry || locked || Boolean(error))
  const choiceId = choice ? `${id}-new-value` : undefined
  const commit = (confirmed = false) => {
    if (!edit.dirty || edit.saving) return
    if (locked || test.stale || choice && !confirmed) { announce(); return }
    const draft = edit.value
    if (draft === String(value)) { discard(); return }
    if (isValid && !isValid(draft)) {
      onDraft?.(null)
      setError(invalidMessage ?? C.editInvalid)
      return
    }
    edit.submit(() => onCommit(draft))
    onDraft?.(null)
  }
  if (reason && !edit.dirty) return <ReadOnly label={label} hideLabel={hideLabel} value={value === '' && placeholder ? placeholder : value} />
  const Input = multiline ? Textarea : type === 'number' ? NumberInput : TextInput
  return <div className={hideLabel ? 'xp-grid-field' : undefined}><Input id={id} label={label} aria-label={label} value={edit.dirty ? edit.value : preview ?? edit.value}
    disabled={disabled && !edit.dirty} readOnly={locked || test.stale || edit.saving} aria-describedby={choiceId} placeholder={placeholder} min={min} max={max} required={required} help={help} error={error ?? undefined}
    onChange={e => {
      if (locked || test.stale || edit.saving) return
      const draft = e.target.value
      setError(null)
      edit.change(draft)
      onDraft?.(draft === String(value) || edit.conflict ? null : draft)
    }} onBlur={() => commit()}
    onKeyDown={e => {
      if (e.key === 'Escape' && edit.dirty && !edit.saving) { e.preventDefault(); e.stopPropagation(); discard() }
      if (e.key === 'Enter' && !e.nativeEvent.isComposing && (choice || !multiline)) {
        e.preventDefault()
        commit()
      }
    }} />
    {choiceId ? <SavedValueChanged id={choiceId} value={String(value)} reason={reason} showReason={false} conflict={edit.conflict} announce={announcement}
      onKeep={!locked && !test.stale && !error ? () => commit(true) : undefined} onDiscard={discard} /> : null}</div>

}
export const positiveInteger = (raw: string) => raw.trim() !== '' && Number.isInteger(Number(raw)) && Number(raw) > 0
export type OptionGroup = { label?: string; options: readonly { label: string; value: string }[] }
export function SelectEdit({ label, value, options, groups, reason, onCommit, readOnlyValue, labelAction }: {
  label: string; value: string; options: readonly { label: string; value: string }[]; reason?: string | null
  onCommit: (value: string) => void; readOnlyValue?: string; labelAction?: ReactNode; groups?: readonly OptionGroup[]
}) {
  const id = useId()
  if (reason) {
    return <ReadOnly label={label} labelAction={labelAction} value={readOnlyValue ?? options.find(o => o.value === value)?.label ?? value} />
  }
  return <Select id={id} label={label} labelAction={labelAction} value={value} onChange={e => onCommit(e.target.value)}>
    {groups ? groups.map((group, index) => group.label
      ? <optgroup key={index} label={group.label}>{group.options.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}</optgroup>
      : group.options.map(option => <option key={option.value} value={option.value}>{option.label}</option>))
      : options.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
  </Select>
}
export function CheckboxList({ label, value, options, reason, onToggle, readOnlyValue }: {
  label: string; value: string[]; options: readonly { label: string; value: string }[]; reason?: string | null
  onToggle: (value: string, checked: boolean) => void; readOnlyValue?: string
}) {
  const id = useId()
  if (reason) return <ReadOnly label={label} value={readOnlyValue ?? value.map(v => options.find(o => o.value === v)?.label ?? v).join(', ')} />
  return <UICheckboxList id={id} label={label} value={value} options={options} onChange={next => {
    const changed = options.find(option => next.includes(option.value) !== value.includes(option.value))
    if (changed) onToggle(changed.value, next.includes(changed.value))
  }} />
}
export function TestName({ test }: SectionProps) {
  return <><TextEdit test={test} label={C.name} value={test.doc?.name ?? ''} reason={reasonFor(test, 'name')}
    onCommit={value => save(test, 'name', () => ({ name: value }))} /><FieldErrors test={test} path="name" /></>
}
export function Hypothesis({ test }: SectionProps) {
  return <><TextEdit test={test} label={C.hypothesis} value={test.doc?.hypothesis ?? ''} multiline
    placeholder={C.hypothesisPlaceholder} reason={reasonFor(test, 'hypothesis')}
    onCommit={value => save(test, 'hypothesis', () => ({ hypothesis: value }))} /><FieldErrors test={test} path="hypothesis" /></>
}
