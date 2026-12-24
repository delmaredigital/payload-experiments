'use client'
import { Banner, Button, toast, useFormInitializing, useRowLabel } from '@payloadcms/ui'
import type { UIFieldClientProps } from 'payload'
import { formatAdminURL } from 'payload/shared'
import { useEffect, useRef, useState, type MouseEvent } from 'react'
import { ConfirmDialog } from '../../ui/Dialog.js'
import { actionTitle } from '../../testSurface/copy/actions.js'
import { READINESS_COPY } from '../../testSurface/copy/readiness.js'
import '../theme.css'
import { copyOriginalIntoVersion, syncExperimentSlots, unwrapExperimentBlock } from '../../blocks/formState.js'
import { BLOCK_COPY, blockSyncNotice, blockUnwrapNotice, blockDeleteConfirmation, blockUnwrapConfirmation, blockRunningUnwrap, blockDecidedUnwrap, blockFinishedCopy } from '../../admin/copy/blocks.js'
import { API_MESSAGES } from '../../testSurface/copy/common.js'
import { canUnwrapOriginal, liveStatus, slotLabel, statusSentence } from './model.js'
import { createApi } from '../../testSurface/api.js'
import { useBlockStatus, setBlockStatus } from './statusCache.js'
import { useBlockForm } from './useBlockForm.js'
import { BlockChangedError, RefusalError } from './formApi.js'
import { notifyTestDocument } from '../../testSurface/surface/watchTestDocument.js'

function errorMessage(error: unknown): string {
  return error instanceof BlockChangedError || error instanceof RefusalError ? error.message : API_MESSAGES.failed
}

export function BlockStatusField({ path }: UIFieldClientProps) {
  const context = useBlockForm(path), { block, field, manager, config, collection, replace } = context
  const initializing = useFormInitializing()
  const status = useBlockStatus(config.routes.api, block?.experiment, true)
  const synced = useRef(false), syncing = useRef(false)
  const [notice, setNotice] = useState(false), [error, setError] = useState<string>(), [busy, setBusy] = useState(false)
  const [syncError, setSyncError] = useState<string>()
  const [confirmation, setConfirmation] = useState<{ name: string; draft: boolean }>()
  const canSync = !initializing && manager && block && field && liveStatus(status) && ['draft', 'stopped'].includes(status.status)
  async function sync() {
    if (!canSync || syncing.current) return
    syncing.current = true; setBusy(true); setSyncError(undefined)
    try {
      const next = syncExperimentSlots(block, status.arms, field)
      if (JSON.stringify(next.slots) !== JSON.stringify(block.slots)) {
        await replace([next]); setNotice(true)
      }
    } catch (error) { setSyncError(errorMessage(error)) }
    finally { syncing.current = false; setBusy(false) }
  }
  useEffect(() => {
    if (synced.current || !canSync) return
    synced.current = true
    void sync()
  })
  if (!status || !manager) return null
  const draft = liveStatus(status) && status.status === 'draft'
  const stopped = liveStatus(status) && status.status === 'stopped'
  async function unwrap(deleteDraft = false) {
    if (!block || !field || busy) return
    setBusy(true); setError(undefined)
    let deleted = false
    try {
      if (deleteDraft) {
        const api = createApi(config.routes.api)
        const found = await api.findTestIdBySlug(block.experiment)
        if (!found.ok) throw new RefusalError(found.message)
        const removed = await api.deleteTest(found.data, { draft: true })
        if (!removed.ok) throw new RefusalError(removed.message)
        deleted = true
        notifyTestDocument(config.routes.api, found.data)
        setBlockStatus(config.routes.api, block.experiment, { deleted: true })
      }
      await replace(unwrapExperimentBlock(block, field))
      setConfirmation(undefined)
      toast.success(blockUnwrapNotice(Boolean(collection?.versions?.drafts), deleted))
    } catch (error) { setError(deleted ? BLOCK_COPY.finishUnwrap : errorMessage(error)) }
    finally { setBusy(false) }
  }
  const sentence = statusSentence(status)
  const controlLabel = slotLabel('control', status)
  const linkedCopy = liveStatus(status) ? status.status === 'running' ? blockRunningUnwrap
    : status.status === 'decided' ? blockDecidedUnwrap
      : status.status === 'archived' && status.winnerArm && !status.discarded ? blockFinishedCopy(slotLabel(status.winnerArm, status), status.winnerArm === 'control', status.winnerArm !== 'control' && canUnwrapOriginal(status, block), controlLabel) : undefined : undefined
  const href = formatAdminURL({ adminRoute: config.routes.admin, path: `/experiments/by-slug/${encodeURIComponent(block?.experiment ?? '')}` })
  return <div>
    {liveStatus(status) && status.status === 'running' ? <Banner>{sentence}</Banner> : linkedCopy && liveStatus(status) && status.status === 'archived' ? null : <p>{sentence}</p>}
    {linkedCopy ? <p>{linkedCopy.before}<a href={href}>{linkedCopy.link}</a>{linkedCopy.after}</p> : null}
    {linkedCopy && liveStatus(status) && status.status === 'archived' && !canUnwrapOriginal(status, block) ? <>
      <p>{BLOCK_COPY.archivedReplaceWhy}</p>
      <ol>{BLOCK_COPY.archivedReplaceSteps.map(step => <li key={step}>{step}</li>)}</ol>
    </> : null}
    {notice ? <p role="status">{blockSyncNotice(Boolean(collection?.versions?.drafts))}</p> : null}
    {canUnwrapOriginal(status, block) || draft || stopped ? <Button disabled={busy} onClick={event => {
      if (draft || stopped) {
        (event?.currentTarget as HTMLElement | undefined)?.focus()
        setError(undefined)
        setConfirmation({ name: status.name, draft })
      } else void unwrap()
    }}>{draft ? BLOCK_COPY.removeAndUnwrap : BLOCK_COPY.unwrap}</Button> : null}
    {confirmation ? <ConfirmDialog title={actionTitle(confirmation.draft ? BLOCK_COPY.deleteAndUnwrap : BLOCK_COPY.unwrap, confirmation.name)}
      description={confirmation.draft ? blockDeleteConfirmation(confirmation.name, controlLabel) : blockUnwrapConfirmation(confirmation.name, controlLabel)}
      cancelLabel={BLOCK_COPY.cancel} onClose={() => setConfirmation(undefined)} busy={busy} busyLabel={READINESS_COPY.changing}
      error={error} confirm={{
        label: confirmation.draft ? BLOCK_COPY.deleteAndUnwrap : BLOCK_COPY.unwrap,
        destructive: true, disabled: confirmation.draft ? !draft : !stopped, onClick: () => unwrap(confirmation.draft),
      }} /> : null}
    {error && !confirmation ? <p role="alert">{error}</p> : null}
    {syncError ? <p role="alert">{syncError}</p> : null}
    {syncError && canSync ? <Button disabled={busy} onClick={() => void sync()}>{BLOCK_COPY.retry}</Button> : null}
  </div>
}

export function BlockSlotRowLabel() {
  const { data, path } = useRowLabel<{ slot?: string }>()
  const { config, block } = useBlockForm(path)
  const status = useBlockStatus(config.routes.api, block?.experiment)
  return <span>{slotLabel(data?.slot ?? '', status)}</span>
}

export function CopyOriginalField({ path }: UIFieldClientProps) {
  const { block, field, form, manager, config, replace } = useBlockForm(path)
  const status = useBlockStatus(config.routes.api, block?.experiment)
  const rowPath = path.slice(0, path.lastIndexOf('.'))
  const slot = form.getDataByPath<string>(`${rowPath}.slot`)
  const [busy, setBusy] = useState(false), [error, setError] = useState<string>()
  const [confirming, setConfirming] = useState(false)
  if (!manager || !field || !block || !slot || slot === 'control' || !liveStatus(status) || !['draft', 'stopped', 'running'].includes(status.status)) return null
  async function copy() {
    if (!block || !field || busy || !slot) return
    setBusy(true); setError(undefined)
    try { await replace([copyOriginalIntoVersion(block, slot, field)]); setConfirming(false) } catch (error) { setError(errorMessage(error)) }
    finally { setBusy(false) }
  }
  function requestCopy(event?: MouseEvent) {
    if (block?.slots.find(row => row.slot === slot)?.blocks?.length) {
      (event?.currentTarget as HTMLElement | undefined)?.focus()
      setError(undefined); setConfirming(true)
    }
    else void copy()
  }
  const controlLabel = slotLabel('control', status)
  return <div><Button disabled={busy} onClick={requestCopy}>{BLOCK_COPY.copy(controlLabel)}</Button>
    <ConfirmDialog open={confirming} title={actionTitle(BLOCK_COPY.replaceVersion, status.name)} description={BLOCK_COPY.confirmCopy(controlLabel)} cancelLabel={BLOCK_COPY.cancel}
      onClose={() => setConfirming(false)} busy={busy} busyLabel={READINESS_COPY.changing} error={error}
      confirm={{ label: BLOCK_COPY.replace, destructive: true, onClick: copy }} />
    {error && !confirming ? <p role="alert">{error}</p> : null}</div>
}
