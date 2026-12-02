'use client'
import { readinessRead } from '../../readinessRead.js'
import { useRef, useState } from 'react'
import { Button } from '../../../ui/Button.js'
import type { ActionTestApi } from '../contracts.js'
import { finishEditCopy, READINESS_COPY as C } from '../../copy/readiness.js'

export function actionWaitMessage(test: Pick<ActionTestApi, 'stale' | 'hasUnsaved' | 'saving' | 'fieldDrafts'>): string | undefined {
  if (test.stale) return C.reloadFirst
  if (test.saving === 'saving') return C.saveFirst
  const draft = Object.values(test.fieldDrafts ?? {})[0]
  return draft ? finishEditCopy(draft.label) : test.hasUnsaved ? C.finishEdits : undefined
}

export function saveStatusMessage(test: ActionTestApi): string | null {
  return test.saving === 'saving' ? C.saving : test.hasUnsaved ? null : test.saving === 'saved' || test.saving === 'idle' ? C.saved : test.saving === 'error' && !test.stale ? test.errors._section ? C.saveGeneralError : C.saveError : null
}

type Props = { test: ActionTestApi; messageInBlockerList?: boolean }

export function ReadinessReadStatus({ test, messageInBlockerList = false }: Props) {
  const inFlight = useRef(false)
  const [retrying, setRetrying] = useState(false)
  async function retry() {
    if (inFlight.current || test.preflightPending || test.hasUnsaved || test.saving === 'saving') return
    inFlight.current = true
    setRetrying(true)
    try { await test.refreshPreflight() } finally { inFlight.current = false; setRetrying(false) }
  }
  const wait = actionWaitMessage(test)
  const read = test.preflightRead ?? (test.preflightError ? readinessRead(test) : undefined)
  return <>
    {read?.message ? <div>{!messageInBlockerList ? <span role="alert">{read.message}</span> : null}{' '}
      {wait && !messageInBlockerList ? <p>{wait}</p> : null}
      {read.retry ? <span title={wait}>
        <Button disabled={retrying || test.preflightPending || test.hasUnsaved || test.saving === 'saving'} onClick={() => { void retry() }}>{C.retry}</Button>
      </span> : null}</div> : null}
  </>
}

export function SaveStatus({ test, messageInBlockerList }: Props) {
  const message = saveStatusMessage(test)
  return <div className="xp-save-status" aria-live="polite">
    {message ? <span role={test.saving === 'error' ? 'alert' : 'status'}>{message}</span> : null}
    <ReadinessReadStatus test={test} messageInBlockerList={messageInBlockerList} />
  </div>
}
