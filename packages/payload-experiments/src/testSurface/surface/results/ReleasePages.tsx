'use client'
import { useEffect, useRef, useState } from 'react'
import type { DocId } from '../../../types/contracts.js'
import { ConfirmDialog } from '../../../ui/Dialog.js'
import { isDestructiveAction } from '../../actions/actions.model.js'
import { createApi } from '../../api.js'
import { ACTIONS_COPY, actionTitle } from '../../copy/actions.js'
import { READINESS_COPY } from '../../copy/readiness.js'
import { RESULTS_COPY as C, pagesReleasedCopy } from '../../copy/results.js'
import { useDateFormatter } from '../../format/useDateFormatter.js'
import { pagesReleasedBy, type PageReleaseDecision } from '../../results/releasePages.model.js'

export function ReleasePagesDialog({ id, name, phase, disabled, apiRoute, onClose, onSuccess, onRefusal }: {
  id: DocId; name?: string; phase?: number; disabled?: boolean; apiRoute: string; onClose(): void; onSuccess(doc?: Record<string, unknown>): void; onRefusal(status: number): void
}) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  const [accessStatus, setAccessStatus] = useState<number>()
  const inFlight = useRef(false)
  const mounted = useRef(true)
  useEffect(() => { mounted.current = true; return () => { mounted.current = false } }, [])
  async function submit() {
    if (disabled || accessStatus || inFlight.current) return
    inFlight.current = true
    setBusy(true)
    setError(undefined)
    const result = await createApi(apiRoute).releasePages(id, phase)
    if (result.ok) {
      if (mounted.current) onClose()
      onSuccess(result.data?.doc)
      return
    }
    if (!mounted.current) return
    setError(result.message)
    setBusy(false)
    inFlight.current = false
    if ([401, 403, 404].includes(result.status)) setAccessStatus(result.status)
    else onRefusal(result.status)
  }
  return <ConfirmDialog title={name ? actionTitle(ACTIONS_COPY.titleLead['release-pages'], name) : C.releasePages} description={C.releasePagesBody}
    onClose={() => { onClose(); if (accessStatus) onRefusal(accessStatus) }} busy={busy} busyLabel={READINESS_COPY.changing}
    cancelLabel={ACTIONS_COPY.cancel} error={error} confirm={{ label: C.releasePages, disabled: disabled || !!accessStatus, destructive: isDestructiveAction('release-pages'), onClick: submit }} />
}

/** An inaccessible or deleted author never hides the recorded release date. */
export function PagesReleased({ decision, apiRoute, userId, userCollection: collection }: {
  decision: PageReleaseDecision; apiRoute: string; userId?: DocId; userCollection?: string
}) {
  const formatDate = useDateFormatter()
  const by = decision.pagesReleasedBy
  const [resolved, setResolved] = useState<{ key: string; author: { name?: string | null; email?: string | null } } | null>(null)
  const key = JSON.stringify([apiRoute, collection, by])
  const own = pagesReleasedBy(by, userId)
  useEffect(() => {
    if (!by || own || !collection) return
    const controller = new AbortController()
    const query = new URLSearchParams({ depth: '0', 'select[name]': 'true', 'select[email]': 'true' })
    void (async () => {
      try {
        const response = await fetch(`${apiRoute.replace(/\/$/, '')}/${encodeURIComponent(collection)}/${encodeURIComponent(by)}?${query}`, {
          method: 'GET', credentials: 'include', signal: controller.signal,
        })
        if (!response.ok) return
        const author = await response.json() as { name?: unknown; email?: unknown } | null
        if (!controller.signal.aborted && author) setResolved({ key, author: {
          name: typeof author.name === 'string' ? author.name : null,
          email: typeof author.email === 'string' ? author.email : null,
        } })
      } catch { /* Keep the audit date when the author cannot be read. */ }
    })()
    return () => controller.abort()
  }, [apiRoute, by, collection, key, own])
  const name = own ?? pagesReleasedBy(by, userId, resolved?.key === key ? resolved.author : null)
  return <p>{pagesReleasedCopy(formatDate(decision.pagesReleasedAt), name)}</p>
}
