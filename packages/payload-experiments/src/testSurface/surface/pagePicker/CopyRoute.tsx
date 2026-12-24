'use client'
import { Fragment, useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import type { Arm } from '../../../types/contracts.js'
import type { CopyPagePlan, CopyPageResult, RefusalCode } from '../../../types/endpoints.js'
import { Button } from '../../../ui/Button.js'
import { ConfirmDialog } from '../../../ui/Dialog.js'
import { actionTitleFor } from '../../copy/actions.js'
import { createApi } from '../../api.js'
import { copiedPage, copyLocation, makeCopyLabel, PAGE_COPY as C, openCollectionCopy } from '../../copy/pages.js'
import { normalisePath } from '../../../runtime/normalisePath.js'
import type { SurfaceProps, TestDocApi } from '../contracts.js'
import type { PageCollection } from './pagePicker.model.js'
import './pagePicker.css'

export function CopyRoute({ collection, arm, test, surface, children, onBusy }: {
  collection: PageCollection; arm: Arm; test: TestDocApi; surface: SurfaceProps; children?: ReactNode; onBusy?: (busy: boolean) => void
}) {
  const [open, setOpen] = useState(false)
  const [plan, setPlan] = useState<CopyPagePlan>()
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState<{ original: string | undefined; message: string; code?: RefusalCode }>()
  const [notice, setNotice] = useState<string>()
  const [copy, setCopy] = useState<CopyPageResult['copy']>()
  const pending = useRef(false)
  const checking = useRef<AbortController | null>(null)
  const root = useRef<HTMLDivElement>(null)
  const focusNext = useRef(false)
  const doc = test.doc
  const editable = doc?.status === 'draft' || doc?.status === 'stopped'
  const control = doc?.arms.find(item => item.kind === 'control')
  const original = control?.pageTarget
  const fallback = failure?.original === original ? failure?.message : undefined
  const fallbackCode = fallback ? failure?.code : undefined
  const disabled = !doc?.updatedAt || test.statusReadPending || test.stale || test.hasUnsaved || test.saving === 'saving' || test.saving === 'error'
  const title = makeCopyLabel(arm.label, control?.label)

  useEffect(() => () => checking.current?.abort(), [])
  useEffect(() => {
    if (open || !focusNext.current) return
    focusNext.current = false
    root.current?.querySelector<HTMLElement>('[data-copy-next]')?.focus()
  }, [open])

  async function show() {
    if (!doc || disabled || checking.current || pending.current) return
    const controller = new AbortController()
    checking.current = controller
    setPlan(undefined)
    setNotice(undefined)
    setOpen(true)
    const result = await createApi(surface.apiRoute).previewPageCopy(doc.id, arm.key, controller.signal)
    if (controller.signal.aborted) return
    checking.current = null
    if (result.ok && result.data) setPlan(result.data)
    else {
      if (!result.ok && result.retryable) setNotice(result.message)
      else setFailure({ original, message: result.ok ? C.copyUnavailable : result.message, code: result.ok ? undefined : result.code })
    }
  }

  function close() {
    if (pending.current) return
    checking.current?.abort()
    checking.current = null
    focusNext.current = !!fallback
    setOpen(false)
    if (notice && plan) void test.reload()
  }

  async function confirm() {
    if (!doc || disabled || !plan || pending.current || plan.updatedAt !== doc.updatedAt) return
    pending.current = true
    setBusy(true)
    onBusy?.(true)
    try {
      const result = await createApi(surface.apiRoute).makePageCopy(doc.id, arm.key, plan)
      if (result.ok) test.acceptTransition?.(result.data)
      if (result.ok && result.data?.copy && result.data.doc) {
        setCopy(result.data.copy)
        await test.refreshPreflight(true)
        focusNext.current = true
        setOpen(false)
      } else {
        if (!result.ok && result.code === 'copy-orphaned') {
          setFailure({ original, message: result.message, code: result.code })
        } else if (result.ok || result.retryable || result.code === 'stale-edit' || result.code === 'round-changed') {
          setNotice(result.ok ? C.copyChanged(control?.label) : result.message)
        } else setFailure({ original, message: result.message, code: result.code })
      }
    } finally {
      pending.current = false
      setBusy(false)
      onBusy?.(false)
    }
  }

  const copied = copy && arm.pageTarget && normalisePath(arm.pageTarget) === normalisePath(copy.path) ? copy : undefined
  const needsCopy = surface.canManage && editable && !arm.pageTarget && Boolean(original)
  const showAction = needsCopy && collection.copyEnabled
  const placement = test.preflight?.pagePlacements?.find(page => page.arm === arm.key && arm.pageTarget &&
    normalisePath(page.path) === normalisePath(arm.pageTarget))
  const draftEditorUrl = !placement?.published ? copied?.editorUrl ?? placement?.editorUrl : undefined
  const makeManually = fallback === C.copyNoDrafts || fallback === C.copyDisabled
  const link = <a href={collection.copyUrl} target="_blank" rel="noopener" data-copy-next>{collection.copyLabel ?? openCollectionCopy(collection.label)}</a>
  return <div className="xp-copy-route" ref={root}>
    {editable && draftEditorUrl ? <div className="xp-copy-success" role="status">
      <p>{copied ? copiedPage(copied.title, copied.path) : C.copyDraftSelected}</p>
      <Button href={draftEditorUrl} target="_blank" rel="noopener" data-copy-next>{copied ? C.copyOpen : C.copyOpenPage}</Button>
      <p>{C.copyPublishWhy}</p>
      <ol><li>{C.copyEdit}</li><li>{C.copyPublish}</li></ol>
      <p>{C.copyPublishedAddress}</p>
      <p>{C.copyRouting(control?.label)}</p>
    </div> : null}
    {showAction && (!fallback || open) ? <Button variant="primary" disabled={disabled} onClick={event => { event.currentTarget.focus(); void show() }}>{title}</Button> : null}
    {editable && !arm.pageTarget && !original ? <p>{C.copyChooseOriginal(control?.label)}</p> : null}
    {needsCopy && !open && fallback ? <p role="status" tabIndex={-1}
      data-copy-next={fallbackCode === 'copy-orphaned' ? true : undefined}>{fallback}</p> : null}
    {needsCopy && !open && fallbackCode === 'copy-no-access' ? <>
      <p tabIndex={-1} data-copy-next>{C.copyAsk(control?.label)}</p>
      <p>{C.copyChooseAfterAsk}</p>
    </> : null}
    {needsCopy && !open && (!collection.copyEnabled || fallback && fallbackCode !== 'copy-no-access' && fallbackCode !== 'copy-orphaned') ?
      <ol>
        <li>{link}</li>
        {makeManually ? <><li>{C.copyNewPage}</li><li>{C.copyContent(control?.label)}</li></> : <li>{C.duplicateStep(control?.label)}</li>}
        <li>{C.keepTitleStep(control?.label)}</li>
        <li>{C.homepageStep}</li>
        <li>{C.ownAddress}</li>
        <li>{C.saveCopy}</li>
        <li>{C.chooseCopy}</li>
      </ol> : null}
    {notice && !open ? <p role="status">{notice}</p> : null}
    {showAction && !fallback ? <p>{C.copyExisting}</p> : null}
    <Fragment key={fallbackCode === 'copy-orphaned' ? 'orphan' : 'picker'}>{children}</Fragment>
    <ConfirmDialog open={open} title={doc?.name ? actionTitleFor(title, doc.name) : title} description={C.copyIntro}
      onClose={close} busy={busy} busyLabel={C.copying}
      cancelLabel={C.copyCancel} error={notice ?? fallback ?? (plan && plan.updatedAt !== doc?.updatedAt ? C.copyChanged(control?.label) : undefined)}
      confirm={{ label: C.copyConfirm, disabled: disabled || !plan || plan.updatedAt !== doc?.updatedAt || !!notice || !!fallback, onClick: confirm }}>
      {plan ? <>
        <dl className="xp-copy-details"><dt>{C.copyTitle}</dt><dd>{plan.title}</dd><dt>{C.copyAddressLabel}</dt><dd>{plan.path}</dd></dl>
        <p>{C.copyVisibility(control?.label)} {copyLocation(collection.label)}</p>
      </> : !notice && !fallback ? <p role="status">{C.copyChecking}</p> : null}
    </ConfirmDialog>
  </div>
}
