'use client'

import { useEffect } from 'react'
import type { DocId } from '../../types/contracts.js'
import { invalidatePlacements } from './placementsCache.js'

const PUCK_SAVE_EVENT = 'payload-puck:save'

/** Listen for payload-puck 0.12.5+ save results through the DOM event. */
export function usePageSaveReadiness(api: string, id: DocId | undefined, page: { collection: string; id: string } | undefined, contentLocale?: string) {
  const collection = page?.collection
  const pageId = page && String(page.id)
  useEffect(() => {
    if (id === undefined || !collection || !pageId) return
    const onSave = (event: Event) => {
      if (!(event instanceof CustomEvent)) return
      const detail: unknown = event.detail
      if (!detail || typeof detail !== 'object') return
      const save = detail as Record<string, unknown>
      if (save.ok !== true || save.id !== pageId || (save.collection !== undefined && save.collection !== collection)) return
      if (save.operation !== 'save' && save.operation !== 'publish' && save.operation !== 'unpublish') return
      if (typeof save.apiEndpoint !== 'string' || (save.locale !== undefined && typeof save.locale !== 'string')) return
      if (save.status !== undefined && save.status !== 'draft' && save.status !== 'published') return
      if (save.error !== undefined) return
      invalidatePlacements(api, id, contentLocale)
    }
    window.addEventListener(PUCK_SAVE_EVENT, onSave)
    return () => window.removeEventListener(PUCK_SAVE_EVENT, onSave)
  }, [api, id, collection, pageId, contentLocale])
}
