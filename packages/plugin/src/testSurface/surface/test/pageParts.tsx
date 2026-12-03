'use client'
import { useState } from 'react'
import { holdoutContent } from '../../copy/audience.js'
import { actionGroupLabel } from '../../actions/actions.model.js'
import type { KindParts, SectionProps } from '../contracts.js'
import { TEST_PAGE as C } from '../../copy/testPage.js'
import { pageTargetIssue, setPageTarget, showsPageTarget } from '../../arms/pageTarget.model.js'
import { normalisePath } from '../../../runtime/normalisePath.js'
import { CopyRoute } from '../pagePicker/CopyRoute.js'
import { PageCombobox } from '../pagePicker/PageCombobox.js'
import { testPageCollection } from '../pagePicker/pagePicker.model.js'
import { PAGE_COPY as P } from '../../copy/pages.js'
import { FieldErrors, reasonFor, save, TextEdit } from './fields.js'

export function VersionContent({ test, surface, armIndex }: SectionProps & { armIndex: number }) {
  const doc = test.doc
  const arm = doc?.arms[armIndex]
  const collection = doc && testPageCollection(surface.pageCollections, doc, test.preflight?.pagePlacements)
  const usesAddress = !collection
  const [wasUsingAddress, setWasUsingAddress] = useState(usesAddress)
  // Readiness can discover a page collection while someone is typing an address.
  const addressKey = `page-address:${arm?.key}`
  if (!test.fieldDrafts?.[addressKey] && wasUsingAddress !== usesAddress) setWasUsingAddress(usesAddress)
  if (!arm || !doc) return null
  if (!showsPageTarget(doc.kind, arm.kind)) return <span className="xp-content-chip">{holdoutContent(actionGroupLabel('control', test.doc?.arms.find(arm => arm.key === 'control')?.label))}</span>
  const placement = test.preflight?.pagePlacements?.find(entry => entry.arm === arm.key && entry.collection === collection?.slug && entry.id != null && arm.pageTarget && normalisePath(entry.path) === normalisePath(arm.pageTarget))
  if (collection && !wasUsingAddress) {
    const picker = <PageCombobox key={`${collection.slug}-${arm.key}`} collection={collection} test={test} armKey={arm.key} apiRoute={surface.apiRoute} contentLocale={surface.contentLocale} />
    return <div className="xp-version-content xp-version-content--page">
      <strong>{P.where}</strong>
      {placement?.id != null && (arm.kind !== 'variant' || placement.published || doc.status !== 'draft' && doc.status !== 'stopped') ? <div>{placement.editorUrl ? <a href={placement.editorUrl} target="_blank" rel="noopener">{P.open}</a> : null}{' '}{placement.url ? <a href={placement.url} target="_blank" rel="noopener">{P.preview}</a> : null}</div> : null}
      {arm.kind === 'variant' ? <CopyRoute key={`${collection.slug}/${arm.key}`} collection={collection} arm={arm} test={test} surface={surface}>{picker}</CopyRoute> : picker}
      <FieldErrors test={test} path={`arms.${armIndex}.pageTarget`} />
    </div>
  }
  const issue = pageTargetIssue(arm.pageTarget, arm.kind)
  return <div className="xp-version-content"><span className={`xp-content-chip ${issue ? 'xp-content-empty' : 'xp-content-ready'}`}>{issue ? C.addPageAddress : C.pageReady}</span><TextEdit test={test} draftKey={addressKey} label={`${arm.label}: ${C.pageAddress}`} value={arm.pageTarget ?? ''} reason={reasonFor(test, 'arms')}
    onCommit={value => save(test, 'arms', () => ({ arms: test.doc!.arms.map(current => current.key === arm.key ? setPageTarget(current, value) : current) }))} />
    {issue ? <p role="alert">{issue}</p> : null}<FieldErrors test={test} path={`arms.${armIndex}.pageTarget`} /></div>
}
export const pageParts: KindParts = { Binding: () => <p>{C.pageBinding}</p>, VersionContent }
