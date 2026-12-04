'use client'
import { Banner } from '../../../ui/Banner.js'
import { holdoutContent } from '../../copy/audience.js'
import { actionGroupLabel } from '../../actions/actions.model.js'
import type { KindParts, SectionProps } from '../contracts.js'
import { Button } from '../../../ui/Button.js'
import { placementPages } from '../../../lib/placementPages.js'
import { TEST_PAGE as C, placementCount } from '../../copy/testPage.js'
import { placementLine, slotReady } from './pageBlock.model.js'
import { placementLabel, placementGroupLabel } from '../../placementLabel.js'

function Binding({ test, surface }: SectionProps) {
  const placements = test.preflight?.placements ?? []
  const pages = placementPages(placements)
  return <div className="xp-page-binding">{surface.editorPlacementMessage ? test.doc?.status === 'running' ? <Banner tone="warning"><span aria-hidden="true">⚠ </span>{surface.editorPlacementMessage}</Banner> : null : placements.length ? <>
    {pages.map(placement => <div className="xp-page-binding-row xp-ui-button-group" key={placement.key}>
      <span>{placementLine(placement)}{placement.slotCount > 1 ? placementCount(placement.slotCount) : null}</span>
      <span className="xp-content-chip">{placement.detail === 'Published' ? C.published : C.draft}</span>
      {placement.editorUrl ? <Button variant="secondary" size="sm" href={placement.editorUrl} aria-label={pages.length > 1 ? `${C.openPage}: ${placementLabel(placement, true)}` : undefined}>{C.openPage}</Button> : null}</div>)}<p className="xp-ui-help">{C.editedOnPage}</p>
  </> : test.preflight?.checks.some(check => !check.ok && check.code === 'no-placements') ? null : <p>{C.notPlaced}</p>}</div>
}
function VersionContent({ test, surface, armIndex, summary }: SectionProps & { armIndex: number; summary?: boolean }) {
  const arm = test.doc?.arms[armIndex]
  if (!arm) return null
  if (arm.kind === 'holdout') return <span className="xp-content-chip">{holdoutContent(actionGroupLabel('control', test.doc?.arms.find(arm => arm.key === 'control')?.label))}</span>
  const live = summary && arm.key !== 'holdout' ? surface.editorPage?.versionContent?.[arm.key] : undefined
  if (summary && !live) return null
  const placements = summary ? [] : test.preflight?.placements ?? []
  const pages = placementPages(placements)
  const localized = pages.some(page => page.allLocales || page.locales?.length)
  const editPages = new Map<string, typeof pages>()
  for (const page of pages) {
    if (!page.editorUrl) continue
    const key = localized ? page.editorUrl : page.key
    const group = editPages.get(key) ?? []
    group.push(page); editPages.set(key, group)
  }
  const ready = live ? live === 'filled' : placements.length > 0 && placements.every(placement => slotReady(placement, arm))
  const label = live === 'partial' ? C.partialSlotContent : ready ? C.ready : C.empty
  return <div className="xp-version-content"><span className={`xp-content-chip ${ready ? 'xp-content-ready' : 'xp-content-empty'}`}>{label}</span>
    <div className="xp-ui-button-group">{[...editPages.values()].map(group => {
      const page = group[0]!
      const label = localized ? `${C.editOnPage}: ${placementGroupLabel(group, surface.contentLanguageLabels)}` : C.editOnPage
      return <Button key={page.key} variant="link" size="sm" href={page.editorUrl!}
        aria-label={localized ? label : pages.length > 1 ? `${C.editOnPage}: ${page.title}` : undefined}>{label}</Button>
    })}</div></div>
}
export const pageBlockParts: KindParts = { Binding, VersionContent }
