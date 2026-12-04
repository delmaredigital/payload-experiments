'use client'
import { Button } from '../../../ui/Button.js'
import { Fragment, useEffect, useId, useRef, useState } from 'react'
import { ChipsInput } from '../../../ui/ChipsInput.js'
import { AUDIENCE_COPY } from '../../copy/audience.js'
import { readCohortRule, writeCohortRule, type CohortRule, type StoredCohortRule } from '../../../cohorts/rule.js'
import { COHORT_COPY, COHORT_EDITOR, cohortRuleSummary } from '../../copy/cohorts.js'
import { sameTestValue } from '../testDocument.model.js'
import type { SectionProps } from '../contracts.js'
import type { TargetingRule } from '../../../types/contracts.js'
import type { TargetingOp } from '../../../targeting/ops.js'
import { coerceValue, emptyListHint, humaniseAttribute, opLabel, opsFor, readListValue, readTargetingRules, valueInput } from '../../targeting/targeting.model.js'
import { TEST_PAGE as C, NUMBER_COMPARISONS } from '../../copy/testPage.js'
import { CheckboxList, FieldErrors, ReadOnly, reasonFor, save, SavedValueChanged, SelectEdit, TextEdit, useDraftAnnouncement, useFieldDraft } from './fields.js'
import { Section } from './Section.js'
import { CohortRuleEditor, EMPTY_COHORT_RULE } from './CohortRuleEditor.js'
import type { CohortSourceOption } from '../../../types/endpoints.js'

export function TargetingSection({ test, surface }: SectionProps) {
  const id = useId()
  const doc = test.doc!
  const rules = readTargetingRules(doc.targeting ?? [])
  // Removing a row invalidates index-based drafts, including unfinished chip text.
  const [rowsRevision, setRowsRevision] = useState(0)
  const [pending, setPending] = useState<Array<{ id: number; before: number; submitted?: CohortRule }>>([])
  const nextDraft = useRef(0)
  const [remembered, setRemembered] = useState<Record<string, { source: CohortSourceOption; preflight: typeof test.preflight }>>({})
  const sourceFor = (id: string) => {
    const picked = remembered[id]
    const saved = test.preflight?.cohortSources?.find(source => String(source.id) === id)
    return picked?.preflight === test.preflight ? picked?.source ?? saved : saved ?? picked?.source
  }
  const onSource = (source: CohortSourceOption) => setRemembered(current => ({
    ...current, [String(source.id)]: { source, preflight: test.preflight },
  }))
  const reason = reasonFor(test, 'targeting')
  type Row = TargetingRule | CohortRule | StoredCohortRule
  const update = (transform: (current: Row[]) => Row[]) => save(test, 'targeting', () => ({ targeting: transform(readTargetingRules(test.doc!.targeting ?? [])) }))
  const remove = (index: number, cohort: boolean) => {
    if (!update(current => current.filter((row, i) => i !== index || (row.kind === 'cohort') !== cohort))) return
    setRowsRevision(revision => revision + 1)
    setPending(rows => rows.map(row => row.before > index ? { ...row, before: row.before - 1 } : row))
  }
  const storedRowKey = (row: Row, index: number) => row.kind === 'cohort'
    ? 'id' in row && row.id != null ? `cohort:${row.id}` : `cohort:${rowsRevision}:${index}:${JSON.stringify(row)}`
    : `row:${rowsRevision}:${index}`
  const newDraftKey = (id: number) => `cohort-new:${id}`
  const inserted = pending.find(row => row.submitted
    && !test.fieldDrafts?.[newDraftKey(row.id)]?.retry
    && sameTestValue(readCohortRule(rules[row.before]), row.submitted))
  const savedInsert = inserted && !test.fieldDrafts?.[newDraftKey(inserted.id)] ? inserted : undefined
  // Until PATCH settles, keep the same mounted editor and hide its optimistic copy.
  useEffect(() => {
    if (!savedInsert) return
    setPending(rows => rows.filter(row => row.id !== savedInsert.id).map(row =>
      row.before > savedInsert.before || row.before === savedInsert.before && row.id > savedInsert.id
        ? { ...row, before: row.before + 1 } : row))
  }, [savedInsert])

  const pendingAt = (before: number) => reason ? [] : pending.filter(row => Math.min(row.before, rules.length) === before).map(row =>
    <CohortRuleEditor key={newDraftKey(row.id)} draftId={newDraftKey(row.id)} index={before} pending saved={EMPTY_COHORT_RULE} test={test} surface={surface}
      sourceFor={sourceFor} onSource={onSource} onRemove={() => setPending(rows => rows.filter(item => item.id !== row.id))}
      onDiscard={() => setPending(rows => rows.map(item => item.id === row.id ? { ...item, submitted: undefined } : item))}
      onSave={rule => {
        if (!update(current => [...current.slice(0, before), writeCohortRule(rule), ...current.slice(before)])) return false
        setPending(rows => rows.map(item => item.id === row.id ? { ...item, before, submitted: rule } : item))
        return true
      }} />)
  // Page block tests are scoped by their page; path rules belong to setting and flag tests (ruling Nov 3).
  const blockPath = (key: string) => test.doc!.kind === 'block' && key === 'path'
  const keys = Object.keys(surface.attributeKeys).filter(key => !blockPath(key))
  const renderRow = (rule: Row, index: number) => {
    if (rule.kind === 'cohort') {
      const cohort = readCohortRule(rule)
      const summary = test.preflight?.cohortSummaries?.find(item => sameTestValue(item.rule, cohort))?.summary
      if (reason) return <p id={`xp-targeting-${index}`} tabIndex={-1}>{summary ?? (cohort ? cohortRuleSummary(cohort) : COHORT_COPY.unavailable)}</p>
      return <CohortRuleEditor test={test} surface={surface} index={index} draftId={storedRowKey(rule, index)}
        saved={cohort ?? EMPTY_COHORT_RULE} sourceFor={sourceFor} onSource={onSource} onRemove={() => remove(index, true)}
        onSave={next => update(current => current.map((row, i) => i === index && row.kind === 'cohort'
          ? { ...writeCohortRule(next), ...('id' in row ? { id: row.id } : {}) } : row))} />
    }
    const removeRule = () => remove(index, false)
    if (blockPath(rule.attribute)) return <div className="xp-targeting-row"><p className="xp-ui-help">{C.blockPathRule}</p>
      <FieldErrors test={test} path={`targeting.${index}`} />
      {!reason ? <div className="xp-ui-button-group"><Button variant="link" size="sm" onClick={removeRule}>{C.removeRule}</Button></div> : null}</div>
    const attribute = surface.attributeKeys[rule.attribute]
    const input = valueInput(attribute, rule.op)
    const setRule = (partial: Partial<TargetingRule>) => update(current => current.map((row, i) => i === index && row.kind !== 'cohort' ? { ...row, ...partial } : row))
    const hint = emptyListHint(rule.op, rule.value)
    const draftKey = JSON.stringify(['targeting', rowsRevision, index, rule.attribute, rule.op, rules.length])
    const changeValue = (raw: unknown) => {
      const current = test.doc!.targeting?.[index]
      const schema = current && current.kind !== 'cohort' && surface.attributeKeys[current.attribute]
      if (!current || current.kind === 'cohort' || !schema) return false
      const value = coerceValue(schema.type, current.op, raw)
      return value !== null && setRule({ value })
    }
    return <div className="xp-targeting-row">
      <SelectEdit label={C.attribute} reason={reason} value={rule.attribute}
        options={[...keys, ...(!attribute ? [rule.attribute] : [])].map(key => ({ value: key, label: humaniseAttribute(key) }))}
        onCommit={value => { const key = String(value); const type = surface.attributeKeys[key]!.type; setRule({ attribute: key, op: 'eq', value: type === 'boolean' ? false : type === 'number' ? 0 : '' }) }} />
      <SelectEdit label={C.comparison} reason={reason} value={rule.op} options={opsFor(attribute?.type).map(op => ({ value: op, label: attribute?.type === 'number' ? NUMBER_COMPARISONS[op as keyof typeof NUMBER_COMPARISONS] : opLabel(attribute!.type, op) }))}
        onCommit={value => { const op = value as TargetingOp; const current = readTargetingRules(test.doc!.targeting ?? [])[index]; setRule({ op, value: coerceValue(attribute!.type, op, (current?.kind === 'cohort' ? undefined : current?.value)) ?? '' }) }} />
      {input.kind === 'multiselect' ? <CheckboxList label={C.value} reason={reason} value={readListValue(rule.value)}
        options={input.options ?? []} onToggle={(value, checked) => {
          const latest = test.doc!.targeting?.[index]
          const values = readListValue(latest?.kind === 'cohort' ? undefined : latest?.value)
          changeValue(checked ? [...new Set([...values, value])] : values.filter(saved => saved !== value))
        }} />
        : input.kind === 'chips' ? <TargetingChips key={draftKey} draftKey={draftKey} test={test} id={`${id}-${index}-value`}
        label={C.targetingValue(humaniseAttribute(rule.attribute))} values={readListValue(rule.value)} reason={reason} onCommit={changeValue} />
        : input.kind === 'select' ? <SelectEdit label={C.value} reason={reason} value={String(rule.value)} options={input.options ?? []} onCommit={changeValue} />
        : input.kind === 'boolean' ? <SelectEdit label={C.value} reason={reason} value={String(rule.value)} options={[{ value: 'true', label: C.yes }, { value: 'false', label: C.no }]} onCommit={changeValue} />
        : <TextEdit test={test} draftKey={draftKey} label={C.value} reason={reason} value={Array.isArray(rule.value) ? rule.value.join(', ') : String(rule.value)} type={input.kind === 'number' ? 'number' : 'text'} onCommit={changeValue} />}
      {hint ? <p>{hint}</p> : null}<FieldErrors test={test} path={`targeting.${index}`} />
      {!reason ? <div className="xp-ui-button-group"><Button variant="link" size="sm" onClick={removeRule}>{C.removeRule}</Button></div> : null}
    </div>
  }
  return <Section surface={surface} test={test} sectionId="who"><p>{rules.length || !reason && pending.length ? C.rulesSummary : C.everyone}</p>
    {[...rules.flatMap((rule, index) => [
      ...pendingAt(index),
      ...(inserted?.before === index ? [] : [<Fragment key={storedRowKey(rule, index)}>{renderRow(rule, index)}</Fragment>]),
    ]), ...pendingAt(rules.length)]}
    {!reason && !keys.length ? <p className="xp-ui-help">{COHORT_EDITOR.noAttributes}</p> : null}
    {!reason ? <div className="xp-ui-button-group"><Button disabled={!keys.length} onClick={() => {
      const attribute = keys[0]!
      const type = surface.attributeKeys[attribute]!.type
      update(current => [...current, { attribute, op: 'eq', value: type === 'boolean' ? false : type === 'number' ? 0 : '' }])
    }}>{C.addRule}</Button>
    <Button disabled={test.stale || test.statusReadPending} onClick={() => {
      const draft = { id: ++nextDraft.current, before: rules.length }
      setPending(rows => [...rows, draft])
    }}>{COHORT_EDITOR.add}</Button></div> : null}<FieldErrors test={test} path="targeting" exact />
  </Section>
}

function TargetingChips({ test, draftKey, id, label, values, reason, onCommit }: {
  test: SectionProps['test']; draftKey: string; id: string; label: string; values: string[]; reason: string | null; onCommit: (value: string[]) => boolean
}) {
  const saved = values.join(', ')
  const draft = useFieldDraft(test, draftKey, label, '', saved)
  const [announcement, announce] = useDraftAnnouncement()
  const choice = draft.dirty && !draft.saving && (draft.conflict || draft.retry || reason)
  const locked = Boolean(reason || test.stale || draft.saving)
  const commit = (text: string, confirmed = false) => {
    if (locked || choice && !confirmed) { announce(); return }
    const next = [...new Set([...values, ...text.split(',').map(value => value.trim()).filter(Boolean)])]
    if (next.length === values.length) { draft.discard(); return }
    if (text !== draft.value || !draft.dirty) draft.change(text)
    draft.submit(() => onCommit(next))
  }
  if (reason && !draft.dirty) return <ReadOnly label={C.value} value={values.join(', ')} />
  const choiceId = choice ? `${id}-new-value` : undefined
  return <>
    <ChipsInput id={id} label={C.value} value={values} disabled={locked}
      description={reason ? undefined : AUDIENCE_COPY.listDescription} placeholder={AUDIENCE_COPY.listPlaceholder} onChange={onCommit}
      draft={{ value: draft.dirty ? draft.value : '', change: draft.change, submit: commit, discard: draft.discard, describedBy: choiceId }} />
    {choiceId ? <SavedValueChanged id={choiceId} value={saved} reason={reason} showReason={false} conflict={draft.conflict} announce={announcement}
      onKeep={!locked ? () => commit(draft.value, true) : undefined} onDiscard={draft.discard} /> : null}
  </>
}
