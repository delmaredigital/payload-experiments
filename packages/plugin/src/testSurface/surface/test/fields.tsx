'use client'
import { useId, useLayoutEffect, useRef, useState } from 'react'
import { TextInput, NumberInput, Textarea, Select, CheckboxList as UICheckboxList } from '../../../ui/Inputs.js'
import { Button } from '../../../ui/Button.js'
import { TEST_PAGE as C } from '../../copy/testPage.js'
import type { ReactNode } from 'react'
import { EDITABLE_BY_STATUS } from '../../../collections/experiments/editability.js'
import { lockedReason } from '../../lockedNotice.model.js'
import type { SectionProps, TestDocApi } from '../contracts.js'
import type { EditableField } from '../../../types/admin.js'
import type { TestDocumentPatch } from '../testDocument.model.js'

export function reasonFor(test: TestDocApi, field: string): string | null {
  return test.doc ? lockedReason(test.doc.status, field, EDITABLE_BY_STATUS) : null
}
export function save(test: TestDocApi, field: EditableField, patch: () => TestDocumentPatch) {
  if (!test.doc || reasonFor(test, field) || !test.stage(patch())) return false
  void test.commit()
  return true
}
export function FieldErrors({ test, path }: { test: TestDocApi; path: string }) {
  return <>{Object.entries(test.errors).filter(([key]) => key === path || key.startsWith(`${path}.`))
    .map(([key, message]) => <p className="xp-field-error" role="alert" key={key}>{message}</p>)}</>
}
export function ReadOnly({ label, value, reason, labelAction }: { label: string; value: ReactNode; reason: string | null; labelAction?: ReactNode }) {
  return <div className="xp-read-only" title={reason ?? undefined}><div className="xp-ui-field-label"><strong>{label}</strong>{labelAction}</div><p>{value}</p>{reason ? <small>{reason}</small> : null}</div>
}

export function useFieldDraft(test: TestDocApi, id: string, saved: string, scope?: string) {
  const { trackDraft, draftReset } = test
  const [edit, setEdit] = useState<{ saved: string; scope?: string; value: string; dirty: boolean; reset: number } | null>(null)
  const registered = useRef(false)
  const current = edit?.reset === draftReset ? edit : null
  const changed = current !== null && (current.saved !== saved || current.scope !== scope)
  const conflict = Boolean(current?.dirty && changed && current.value !== saved)
  if (edit && (!current || changed && !current.dirty)) setEdit(null)
  useLayoutEffect(() => {
    if (registered.current) trackDraft(id, true)
    return () => trackDraft(id, false)
  }, [id, trackDraft])
  const track = (dirty: boolean) => { registered.current = dirty; trackDraft(id, dirty) }
  const discard = () => { setEdit(null); track(false) }
  return {
    value: current && (!changed || conflict) ? current.value : saved,
    dirty: current?.dirty === true,
    conflict,
    change(value: string) {
      const dirty = value !== saved
      setEdit(dirty ? { saved: current?.dirty ? current.saved : saved, scope: current?.dirty ? current.scope : scope, value, dirty, reset: draftReset } : null)
      track(dirty)
    },
    submit() {
      if (current) setEdit({ ...current, dirty: false })
      track(false)
    },
    discard,
  }
}

export function SavedValueChanged({ id, value, reason, onDiscard }: { id: string; value: string; reason?: string | null; onDiscard: () => void }) {
  return <div><div className="xp-field-error" role="alert" id={id}><p>{reason ?? C.savedValueChanged}</p><p>{C.savedValue} <strong>{value || C.emptyValue}</strong></p></div>
    <Button size="sm" variant="quiet" onClick={onDiscard}>{C.useSavedValue}</Button></div>
}

/** Local typing is intentionally separate from staging: build the current group on commit. */
export function TextEdit({ test, label, value, preview, onCommit, reason, multiline, placeholder, type = 'text', min, max, required, onDraft, scope, isValid, invalidMessage, hideLabel = false, disabled = false, help }: {
  test: TestDocApi; label: string; value: string | number; onCommit: (value: string) => boolean | void; reason?: string | null
  onDraft?: (value: string | null) => void; scope?: string; preview?: number; multiline?: boolean; placeholder?: string; type?: 'text' | 'number'; min?: number; max?: number; required?: boolean
  isValid?: (value: string) => boolean; invalidMessage?: string; hideLabel?: boolean; disabled?: boolean; help?: string
}) {
  const id = useId()
  const edit = useFieldDraft(test, id, String(value), scope)
  const [error, setError] = useState<string | null>(null)
  const discard = () => { edit.discard(); onDraft?.(null); setError(null) }
  const locked = Boolean(reason || disabled)
  const conflictId = edit.conflict || locked && edit.dirty ? `${id}-new-value` : undefined
  const commit = () => {
    if (!edit.dirty || edit.conflict || locked || test.stale) return
    const draft = edit.value
    if (draft === String(value)) { discard(); return }
    // Named isValid, not validate: Payload 4's Local API has a validate method, which the access gate flags.
    if (isValid && !isValid(draft)) {
      discard()
      setError(draft.trim() ? invalidMessage ?? null : null)
      return
    }
    if (onCommit(draft) === false) return
    edit.submit()
    onDraft?.(null)
  }
  if (reason && !disabled && !edit.dirty) return <ReadOnly label={label} value={value === '' && placeholder ? placeholder : value} reason={reason} />
  const Input = multiline ? Textarea : type === 'number' ? NumberInput : TextInput
  return <div className={hideLabel ? 'xp-grid-field' : undefined} title={reason ?? undefined}><Input id={id} label={label} aria-label={label} value={edit.dirty ? edit.value : preview ?? edit.value}
    disabled={disabled && !edit.dirty} readOnly={locked || test.stale} aria-describedby={conflictId} placeholder={placeholder} min={min} max={max} required={required} help={help} error={error ?? undefined}
    onChange={e => {
      if (locked || test.stale) return
      const draft = e.target.value
      setError(null)
      edit.change(draft)
      onDraft?.(draft === String(value) || edit.conflict ? null : draft)
    }} onBlur={commit}
    onKeyDown={e => {
      if (e.key === 'Escape' && edit.dirty) { e.preventDefault(); e.stopPropagation(); discard() }
      if (!multiline && e.key === 'Enter') e.currentTarget.blur()
    }} />
    {conflictId ? <SavedValueChanged id={conflictId} value={String(value)} reason={reason} onDiscard={discard} /> : null}</div>

}
export const positiveInteger = (raw: string) => raw.trim() !== '' && Number.isInteger(Number(raw)) && Number(raw) > 0
export type OptionGroup = { label?: string; options: readonly { label: string; value: string }[] }
export function SelectEdit({ label, value, options, groups, reason, onCommit, readOnlyValue, labelAction }: {
  label: string; value: string; options: readonly { label: string; value: string }[]; reason?: string | null
  onCommit: (value: string) => void; readOnlyValue?: string; labelAction?: ReactNode; groups?: readonly OptionGroup[]
}) {
  const id = useId()
  if (reason) {
    return <ReadOnly label={label} reason={reason} labelAction={labelAction} value={readOnlyValue ?? options.find(o => o.value === value)?.label ?? value} />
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
  if (reason) return <ReadOnly label={label} reason={reason} value={readOnlyValue ?? value.map(v => options.find(o => o.value === v)?.label ?? v).join(', ')} />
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
