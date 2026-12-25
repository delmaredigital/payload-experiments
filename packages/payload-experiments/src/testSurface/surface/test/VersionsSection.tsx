'use client'
import { useId, useState } from 'react'
import { Button } from '../../../ui/Button.js'
import { Range } from '../../../ui/Inputs.js'
import type { Arm } from '../../../types/contracts.js'
import type { KindParts, SectionProps } from '../contracts.js'
import { TEST_PAGE as C } from '../../copy/testPage.js'
import { actionGroupLabel } from '../../actions/actions.model.js'
import { ARMS_COPY, GROUP_LABELS, issueMessage } from '../../copy/arms.js'
import { addHoldoutArm, addVariant, issuesByRow, removeArm, splitEvenly, totalWeight, withSlotsFor } from '../../arms/arms.model.js'
import { LOCKED_MESSAGES } from '../../copy/common.js'
import { allocationSentence } from '../../allocation.model.js'
import { balanceWeight, orderedVersions, trafficShares, trafficSplit } from './testPage.model.js'
import { FieldErrors, reasonFor, save, SavedValueChanged, TextEdit, useDraftAnnouncement, useFieldDraft } from './fields.js'
import { PAGE_COPY } from '../../copy/pages.js'
import { testPageCollection } from '../pagePicker/pagePicker.model.js'
import { Section } from './Section.js'
import { readinessCaveats } from '../readiness/readiness.model.js'
import { Caveats } from '../readiness/Caveats.js'

const COLOURS = { control: 'var(--xp-series-muted)', variantA: 'var(--xp-series-a)', variantB: 'var(--xp-series-b)', variantC: 'var(--xp-series-c)', holdout: 'var(--xp-series-muted)' }
export function VersionsSection({ test, surface, parts, contentOnCanvas = false }: SectionProps & { parts: KindParts; contentOnCanvas?: boolean }) {
  const id = useId()
  const doc = test.doc!
  const [weightEdit, setWeightEdit] = useState<{ split: string; key: Arm['key']; weight: number } | null>(null)
  const split = trafficSplit(doc.arms)
  const allocationEdit = useFieldDraft(test, 'allocation', C.allocation, String(doc.allocation))
  const [announcement, announce] = useDraftAnnouncement()
  const allocation = Number(allocationEdit.value)
  const allocationReason = reasonFor(test, 'allocation')
  const allocationConflict = allocationEdit.dirty && !allocationEdit.saving && (allocationEdit.conflict || allocationEdit.retry || allocationReason) ? `${id}-new-value` : undefined
  if (weightEdit && (weightEdit.split !== split || test.mountDraft && !test.fieldDrafts?.[`share:${weightEdit.key}`])) setWeightEdit(null)
  const reason = reasonFor(test, 'arms')
  const setting = doc.kind === 'flag' || doc.kind === 'code'
  const live = weightEdit && !reason ? balanceWeight(doc.arms, weightEdit.key, weightEdit.weight) : doc.arms
  const ordered = orderedVersions(live)
  const shares = trafficShares(ordered.map(row => row.arm))
  const issues = issuesByRow(doc.kind === 'block' ? withSlotsFor(live, 'block') : live, doc.kind)
  const controlLabel = live.find(arm => arm.kind === 'control')?.label
  const update = (transform: (arms: Arm[]) => Arm[]) => save(test, 'arms', () => ({ arms: withSlotsFor(transform(test.doc!.arms), test.doc!.kind) }))
  const commitAllocation = (confirmed = false) => {
    if (!allocationEdit.dirty || allocationEdit.saving) return
    if (allocationReason || test.stale || allocationConflict && !confirmed) { announce(); return }
    if (allocation === doc.allocation) allocationEdit.discard()
    else allocationEdit.submit(() => save(test, 'allocation', () => ({ allocation })))
  }
  return <Section surface={surface} test={test} sectionId="versions">
    {doc.kind === 'page' && testPageCollection(surface.pageCollections, doc, test.preflight?.pagePlacements)?.contentChecks === false ? <p>{PAGE_COPY.contentChecksOff}</p> : null}
    {contentOnCanvas ? <p className="xp-versions-note">{C.editVersionsOnCanvas}</p> : null}
    <Caveats caveats={readinessCaveats(test, surface.adminRoute).filter(caveat => caveat.section === 'versions')} />
    <div className={`xp-version-rows${setting ? ' xp-version-rows--setting' : ''}`}>
      <div className="xp-version-grid-head" aria-hidden="true"><span>{C.label}</span>{setting ? <span>{C.valueColumn}</span> : <><span>{C.weight}</span><span /><span /></>}</div>
    {ordered.filter(({ arm }) => doc.kind !== 'page' || arm.kind !== 'holdout').map(({ arm, index }) => {
      const fieldLabel = arm.kind === 'control' ? actionGroupLabel(arm.key, arm.label) : GROUP_LABELS[arm.key]
      const name = contentOnCanvas ? <span>{arm.label}</span> : <TextEdit test={test} label={`${fieldLabel}: ${C.label}`} draftKey={`${GROUP_LABELS[arm.key]}: ${C.label}`} value={arm.label} reason={reason} hideLabel
        onCommit={label => update(arms => arms.map(current => current.key === arm.key ? { ...current, label } : current))} />
      const weight = <TextEdit test={test} draftKey={`share:${arm.key}`} label={`${fieldLabel}: ${C.weight}`} type="number" min={0} max={100} value={doc.arms[index]!.weight} preview={weightEdit?.key !== arm.key ? arm.weight : undefined} scope={split} reason={reason} hideLabel={!setting}
        isValid={raw => raw.trim() !== '' && Number.isInteger(Number(raw)) && Number(raw) >= 0 && Number(raw) <= 100} invalidMessage={C.invalidShare}
        onDraft={value => setWeightEdit(value === null ? null : { split, key: arm.key, weight: Number(value) })}
        onCommit={value => update(arms => balanceWeight(arms, arm.key, Number(value)))} />
      const remove = !reason && !contentOnCanvas && arm.kind !== 'control'
        ? <Button variant="quiet" size="sm" onClick={() => update(arms => splitEvenly(removeArm(arms, arm.key)))}>{C.remove}</Button> : null
      return <article className="xp-version-row" key={arm.key} id={`xp-version-${arm.key}`} aria-label={arm.label} tabIndex={-1}>
      {setting ? <div className="xp-setting-version-name">{name}{!reason || test.fieldDrafts?.[`share:${arm.key}`] ? weight : null}{remove}</div> : <>{name}{weight}</>}
      <parts.VersionContent test={test} surface={surface} armIndex={index} summary={contentOnCanvas} />
      {!setting && !reason ? <div className="xp-ui-button-group xp-version-remove">{remove}</div> : null}
      {issues.rows[index]?.map((issue, i) => <p role="alert" key={i}>{issueMessage(issue, totalWeight(live), controlLabel)}</p>)}
      <FieldErrors test={test} path={`arms.${index}`} />
    </article>
    })}</div>
    <div className="xp-traffic-bar" role="img" aria-label={`${C.traffic}: ${ordered.map(({ arm }) => `${arm.label} ${arm.weight}%`).join(', ')}`}>
      {ordered.map(({ arm }, i) => <span key={arm.key} style={{ width: `${shares[i]}%`, background: COLOURS[arm.key] }} />)}</div>
    <div className="xp-split-legend">{ordered.map(({ arm }) => <span key={arm.key}><i style={{ background: COLOURS[arm.key] }} />{arm.label} {arm.weight}%</span>)}</div>
    {!reason ? <p className="xp-ui-help">{C.balanceHelp}</p> : null}
    {issues.form.map((issue, i) => <p role="alert" key={i}>{issueMessage(issue, totalWeight(live), controlLabel)}</p>)}
    {test.errors.arms ? <p role="alert">{test.errors.arms}</p> : null}
    {!reason && !contentOnCanvas ? <div className="xp-section-actions xp-ui-button-group">
      <Button disabled={doc.arms.filter(arm => arm.kind === 'variant').length >= 3} onClick={() => update(arms => addVariant(arms, doc.kind))}>{C.addVersion}</Button>
      {doc.kind !== 'page' ? <Button disabled={doc.arms.some(arm => arm.kind === 'holdout')} onClick={() => update(addHoldoutArm)}>{C.addHoldout}</Button> : null}
      <Button onClick={() => update(splitEvenly)}>{C.split}</Button></div> : null}{doc.kind !== 'page' && doc.arms.some(arm => arm.kind === 'holdout') ? <p className="xp-ui-help">{ARMS_COPY.holdout(actionGroupLabel('control', doc.arms.find(arm => arm.key === 'control')?.label))}</p> : null}
    {allocationReason && !allocationEdit.dirty ? null
      : <Range id={id} label={C.allocation} aria-valuetext={`${allocation}%`} help={allocationReason ? `${allocation}%` : undefined} min={1} max={100} value={allocation} aria-describedby={allocationConflict}
        disabled={Boolean(allocationReason || test.stale || allocationEdit.saving)} onChange={e => allocationEdit.change(e.target.value)} onPointerUp={() => commitAllocation()}
        onKeyDown={e => { if (e.key === 'Enter' && allocationConflict) { e.preventDefault(); announce() }
          if (e.key === 'Escape' && allocationEdit.dirty && !allocationEdit.saving) { e.preventDefault(); e.stopPropagation(); allocationEdit.discard() } }}
        onKeyUp={e => { if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End', 'PageUp', 'PageDown'].includes(e.key)) commitAllocation() }}
        onBlur={() => commitAllocation()} />}
    {allocationConflict ? <SavedValueChanged id={allocationConflict} value={`${doc.allocation}%`} reason={allocationReason} showReason={false} conflict={allocationEdit.conflict} announce={announcement}
      onKeep={!allocationReason && !test.stale ? () => commitAllocation(true) : undefined} onDiscard={allocationEdit.discard} /> : null}
    {doc.status === 'running' && doc.allocation < 100 ? <p className="xp-ui-help">{LOCKED_MESSAGES.runningAllocation}</p> : null}
    <p>{allocationSentence({ allocation: allocationReason ? doc.allocation : allocation, unitType: doc.unitType, arms: live, status: doc.status })}</p>
    <FieldErrors test={test} path="allocation" />
  </Section>
}
