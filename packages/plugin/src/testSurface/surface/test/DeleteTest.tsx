'use client'
import { placementLanguageSuffix } from '../../copy/languages.js'
import { useCallback, useEffect, useRef, useState } from 'react'
import type { DeleteImpactResult } from '../../../types/endpoints.js'
import type { DocId, ExperimentKind } from '../../../types/contracts.js'
import { createApi } from '../../api.js'
import { API_MESSAGES } from '../../copy/common.js'
import { DELETE_TEST as C, deleteStatusCopy } from '../../copy/testPage.js'
import { useOnTestReturn } from '../../useOnTestReturn.js'
import { Button } from '../../../ui/Button.js'
import { ConfirmDialog } from '../../../ui/Dialog.js'
import { canDeleteTest } from '../../actions/actions.model.js'
import { READINESS_COPY } from '../../copy/readiness.js'
import { surfaceUrls } from '../../surfaceUrls.js'
import type { SectionProps } from '../contracts.js'
import { notifyTestDocument } from '../watchTestDocument.js'

export type DeleteOutcome = 'done' | 'already'
type Blocked = { state: 'blocked'; message: string; reason?: 'invalid-status' | 'already-deleted' | 'access'; refusedStatus?: string }
type Impact = { state: 'loading' | 'failed' } | { state: 'ready'; data: DeleteImpactResult }
  | Blocked
const VISIBLE_PAGES = 5
export const DELETE_IMPACT_TIMEOUT_MS = 15_000

export function DeleteTestAction({ test, surface }: SectionProps) {
  if (!test.doc) return null
  return <DeleteTest key={test.doc.id} test={test.doc} canManage={surface.canManage} statusReadPending={test.statusReadPending}
    apiRoute={surface.apiRoute} contentLocale={surface.contentLocale} onStatusChanged={() => { void test.reload() }}
    onDeleted={outcome => window.location.assign(surfaceUrls.home(surface.adminRoute, { deleted: outcome }))} />
}

/** Matches deleteExperiment's status guard; the server rechecks under its lock. */
export function DeleteTest({ test, canManage, apiRoute, contentLocale, onDeleted, onStatusChanged, onDialogChange, fromMenu = false, statusReadPending }: {
  test: { id: DocId; name: string; status: string; kind?: ExperimentKind; updatedAt?: unknown }; canManage: boolean; apiRoute: string; contentLocale?: string
  onDeleted: (outcome: DeleteOutcome) => void
  onStatusChanged: () => void
  onDialogChange?: (open: boolean) => void
  fromMenu?: boolean
  statusReadPending?: boolean
}) {
  const [open, setOpen] = useState(fromMenu)
  const [busy, setBusy] = useState(false)
  const pending = useRef(false)
  const actions = useRef<HTMLDivElement>(null)
  const [error, setError] = useState<string>()
  const [checked, setChecked] = useState<{ key: string; impact: Impact }>()
  const [refusal, setRefusal] = useState<Blocked>()
  const [checkAttempt, setCheckAttempt] = useState(0)
  const checkKey = JSON.stringify([test.id, apiRoute, contentLocale, test.status, typeof test.updatedAt === 'string' ? test.updatedAt : null, checkAttempt])
  const impact: Impact = refusal ?? (checked?.key === checkKey ? checked.impact : { state: 'loading' })
  const deletable = canDeleteTest(test.status)
  const statusMessage = deletable ? undefined : deleteStatusCopy(test.status, test.kind)
  const blocked = !canManage ? API_MESSAGES.forbidden : impact.state === 'blocked'
    ? (impact.reason === 'invalid-status' ? statusMessage ?? impact.message : impact.message)
    : statusMessage
  useOnTestReturn(useCallback(() => {
    if (!pending.current) setCheckAttempt(value => value + 1)
  }, []), open && !blocked)
  useEffect(() => {
    if (open && blocked && !busy) actions.current?.querySelector<HTMLButtonElement>('[data-dialog-cancel]')?.focus()
  }, [open, blocked, busy])
  useEffect(() => {
    if (!open || !deletable || !canManage || refusal) return
    let current = true
    const controller = new AbortController()
    const record = (impact: Impact) => setChecked({ key: checkKey, impact })
    const timer = setTimeout(() => {
      if (!current) return
      current = false; controller.abort(); record({ state: 'failed' })
    }, DELETE_IMPACT_TIMEOUT_MS)
    void createApi(apiRoute, contentLocale).deleteImpact(test.id, controller.signal).then(result => {
      if (!current) return
      clearTimeout(timer)
      if (result.ok) {
        record(readableImpact(result.data)
          ? { state: 'ready', data: result.data } : { state: 'blocked', message: API_MESSAGES.unreadable })
      } else if (result.status === 0 || result.status >= 500) record({ state: 'failed' })
      else if (result.status === 404) setRefusal({ state: 'blocked', message: C.alreadyDeleted, reason: 'already-deleted' })
      else if (result.status === 409 && result.code === 'invalid-status') {
        setRefusal({ state: 'blocked', message: result.message, reason: 'invalid-status', refusedStatus: test.status })
      } else setRefusal({ state: 'blocked', message: result.message, reason: [401, 403].includes(result.status) ? 'access' : undefined })
      if (!result.ok && !onDialogChange && result.status === 409) onStatusChanged()
    })
    return () => { current = false; clearTimeout(timer); controller.abort() }
  }, [open, deletable, canManage, refusal, checkKey, test.id, apiRoute, contentLocale])
  if (!open && (!canManage || !deletable)) return null
  const checking = impact.state === 'loading'
  function showDialog() {
    setError(undefined)
    setChecked(undefined)
    setRefusal(undefined)
    setOpen(true)
    onDialogChange?.(true)
  }
  function close() {
    setOpen(false)
    onDialogChange?.(false)
    // Keep the refusal visible until dismissed. Reloading can move the row to another group.
    if (impact.state === 'blocked' && impact.reason === 'already-deleted') onDeleted('already')
    if (impact.state === 'blocked' && impact.reason === 'access') onStatusChanged()
    if (onDialogChange && impact.state === 'blocked' && impact.reason === 'invalid-status') onStatusChanged()
  }
  async function remove() {
    if (blocked || checking || statusReadPending || pending.current) return
    pending.current = true; setBusy(true); setError(undefined)
    const result = await createApi(apiRoute).deleteTest(test.id)
    if (result.ok || result.status === 404) {
      if (result.ok) notifyTestDocument(apiRoute, test.id)
      setOpen(false)
      onDialogChange?.(false)
      onDeleted(result.ok ? 'done' : 'already')
    } else if (result.status === 409 && result.code === 'invalid-status') {
      setRefusal({ state: 'blocked', message: result.message, reason: 'invalid-status', refusedStatus: test.status })
      if (!onDialogChange) onStatusChanged()
    } else if (result.status === 401 || result.status === 403) {
      setRefusal({ state: 'blocked', message: result.message, reason: 'access' })
    } else {
      setError(result.message)
      if (result.status === 409) onStatusChanged()
    }
    pending.current = false; setBusy(false)
  }
  return <>
    {!fromMenu && canManage && deletable && !statusReadPending && (refusal?.reason !== 'invalid-status' || refusal.refusedStatus !== test.status)
      ? <Button variant="quiet" size="sm" onClick={event => { event.currentTarget.focus(); showDialog() }}>{C.action}</Button> : null}
    <div ref={actions}><ConfirmDialog open={open} title={C.title(test.name)} description={blocked ? undefined : C.consequences} busy={busy} busyLabel={READINESS_COPY.changing} onClose={close}
      cancelLabel={blocked ? C.close : C.cancel} error={blocked ?? error}
      confirm={blocked ? undefined : { label: C.action, destructive: true, disabled: checking || statusReadPending, onClick: remove }}>
      {blocked ? (impact.state === 'blocked' && impact.reason === 'invalid-status' ? impact.refusedStatus : test.status) === 'running' && canManage ?
        <ol>{C.runningSteps.map(step => <li key={step}>{step}</li>)}</ol> : null : <>
        <p>{C.content}</p>
        <p role="status" aria-atomic="true">{checking ? C.checking : impact.state === 'failed' ? C.checkFailed : impact.state === 'ready' ? impactSummary(impact.data) : ''}</p>
        {impact.state === 'ready' ? <ImpactDetails impact={impact.data} /> : null}
      </>}
    </ConfirmDialog></div>
  </>
}

function readableImpact(impact: DeleteImpactResult | undefined): impact is DeleteImpactResult {
  if (impact?.effect === 'none') return true
  if (impact?.effect === 'page') return typeof impact.winnerPath === 'string' && Array.isArray(impact.addresses)
    && impact.addresses.every(path => typeof path === 'string')
    && (impact.afterPaths === undefined || impact.afterPaths !== null && typeof impact.afterPaths === 'object'
      && Object.values(impact.afterPaths).every(path => typeof path === 'string'))
  return impact?.effect === 'block' && typeof impact.controlLabel === 'string' && Number.isInteger(impact.pageCount)
    && Number.isInteger(impact.unreadablePages) && Array.isArray(impact.placements) && impact.placements.every(place =>
      typeof place?.title === 'string' && typeof place.before?.label === 'string' && typeof place.after?.label === 'string'
      && (place.path === null || typeof place.path === 'string')
      && (place.locales === undefined || Array.isArray(place.locales) && place.locales.every(locale => typeof locale === 'string')))
}

function impactSummary(impact: DeleteImpactResult): string {
  return impact.effect === 'none' ? C.noEffect : C.changedPages(impact.effect === 'block' ? impact.pageCount : impact.addresses.length)
}

function ImpactDetails({ impact }: { impact: DeleteImpactResult }) {
  if (impact.effect === 'none') return null
  const places = impact.effect === 'block' ? impact.placements.map(place =>
    `${place.title}${place.path ? ` (${place.path})` : ''}${placementLanguageSuffix(place)}: ${C.versionChange(place.before.label, place.after.label)}`)
    : impact.addresses.map(path => `${path}: ${C.versionChange(impact.winnerPath, impact.afterPaths?.[path] ?? path)}`)
  return <>
    {places.length ? <><p>{impact.effect === 'block' ? C.blockWinner(impact.controlLabel) : C.pageWinner}</p><p>{C.currentSite}</p></> : null}
    {places.length ? <ul>{places.slice(0, VISIBLE_PAGES).map((place, index) => <li key={index}>{place}</li>)}</ul> : null}
    {places.length > VISIBLE_PAGES ? <p>{C.morePages(places.length - VISIBLE_PAGES)}</p> : null}
    {impact.effect === 'block' && impact.unreadablePages > 0 ? <p>{C.unreadablePages(impact.unreadablePages, impact.pageCount)}</p> : null}
  </>
}
