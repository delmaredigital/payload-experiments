'use client'
import { useEffect } from 'react'
import type { DocId } from '../../types/contracts.js'
import { watchPlacementNotice } from './placementsCache.js'

/** Visible guidance refreshes sooner than idle status. */
export function usePlacementNotice(api: string, id: DocId | undefined, message: string | undefined, contentLocale?: string, watchStatus = false) {
  const showing = message !== undefined && id !== undefined
  useEffect(() => {
    if (id === undefined || (!showing && !watchStatus)) return
    return watchPlacementNotice(api, id, document, contentLocale, showing)
  }, [api, id, showing, contentLocale, watchStatus])
}
