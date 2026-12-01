'use client'

import { useEffect } from 'react'
import type { DocId } from '../../types/contracts.js'
import { invalidatePlacements } from './placementsCache.js'

/** Payload Puck's built-in editor exposes no save callback through integrations.
 * Observe its completed same-origin page request. Custom editors and browsers
 * without Resource Timing still use the placement watcher.
 */
export function usePageSaveReadiness(api: string, id: DocId | undefined, page: { collection: string; id: string } | undefined, contentLocale?: string) {
  const collection = page?.collection
  const pageId = page?.id
  useEffect(() => {
    if (id === undefined || !collection || !pageId || !globalThis.PerformanceObserver?.supportedEntryTypes?.includes('resource')) return
    const endpoint = new URL(`/api/puck/${encodeURIComponent(collection)}/${encodeURIComponent(pageId)}`, window.location.origin)
    const observer = new PerformanceObserver(entries => {
      const completed = entries.getEntriesByType('resource').some(entry => {
        const response = entry as PerformanceResourceTiming
        const status = response.responseStatus
        if (response.initiatorType !== 'fetch' || status && (status < 200 || status >= 300)) return false
        const url = new URL(response.name)
        return url.origin === endpoint.origin && url.pathname === endpoint.pathname
      })
      if (completed) invalidatePlacements(api, id, contentLocale)
    })
    observer.observe({ type: 'resource' })
    return () => observer.disconnect()
  }, [api, id, collection, pageId, contentLocale])
}
