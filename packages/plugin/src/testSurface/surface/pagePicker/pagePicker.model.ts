import type { Arm, DocId } from '../../../types/contracts.js'
import type { PageRow, PreflightResult } from '../../../types/endpoints.js'
import type { TestsSurfaceProps } from '../../../types/surface.js'
import { normalisePath } from '../../../runtime/normalisePath.js'
import { PAGE_COPY, usedAddressCopy, usedPageCopy } from '../../copy/pages.js'
import { actionGroupLabel } from '../../actions/actions.model.js'

export type { PageRow }
export type PageCollection = NonNullable<TestsSurfaceProps['pageCollections']>[number]
export type PageSelections = Partial<Record<Arm['key'], { id: DocId; path: string; title?: string; published?: boolean }>>
/** The server resolves legacy collections; the client consumes its placements verbatim. */
export function testPageCollection(collections: readonly PageCollection[] | undefined, doc: { pageCollection?: string | null }, placements: PreflightResult['pagePlacements']) {
  const slug = doc.pageCollection || placements?.find(entry => entry.collection)?.collection
  return collections?.find(entry => entry.slug === slug)
}
export const controlFirst = (arms: readonly Arm[]) => [...arms].sort((a, b) => Number(b.kind === 'control') - Number(a.kind === 'control'))
/** Identity wins over address, so distinct documents sharing an address get actionable copy. */
export function disabledPageReason(row: PageRow, ownKey: string, arms: readonly Arm[], placements: PreflightResult['pagePlacements'], chosen: PageSelections, collection: string, collectionSlug?: string): string | null {
  if (row.path === null || row.pathKey === null) return PAGE_COPY.noPath
  const others = controlFirst(arms).filter(arm => arm.key !== ownKey && arm.kind !== 'holdout')
  for (const arm of others) {
    const selection = chosen[arm.key]
    const remembered = selection && arm.pageTarget && normalisePath(selection.path) === normalisePath(arm.pageTarget) ? selection.id : undefined
    const id = remembered ?? placements?.find(entry => entry.arm === arm.key && (!collectionSlug || entry.collection === collectionSlug))?.id
    if (id != null ? String(id) === String(row.id) : Boolean(arm.pageTarget && normalisePath(arm.pageTarget) === row.pathKey)) {
      return usedPageCopy(actionGroupLabel(arm.key, arm.label))
    }
  }
  const same = others.find(arm => arm.pageTarget && normalisePath(arm.pageTarget) === row.pathKey)
  return same ? usedAddressCopy(actionGroupLabel(same.key, same.label), row.path, collection) : null
}
/** Pure request revision comparison, also used after an aborted transport resolves. */
export const isLatestPageRequest = (response: number, latest: number) => response === latest

const relative = new Intl.RelativeTimeFormat('en-US', { numeric: 'auto' })
export function lastEdited(updatedAt: string | undefined, now: number): string | undefined {
  if (!updatedAt) return
  const minutes = Math.floor((now - Date.parse(updatedAt)) / 60_000)
  if (!Number.isFinite(minutes)) return
  if (minutes < 1) return PAGE_COPY.justNow
  if (minutes < 60) return relative.format(-minutes, 'minute')
  if (minutes < 1440) return relative.format(-Math.floor(minutes / 60), 'hour')
  const days = Math.floor(minutes / 1440)
  if (days < 30) return relative.format(-days, 'day')
  if (days < 365) return relative.format(-Math.floor(days / 30), 'month')
  return relative.format(-Math.floor(days / 365), 'year')
}
