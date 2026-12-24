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

type SaveState = Pick<ActionTestApi, 'saving' | 'hasUnsaved' | 'stale' | 'errors'>

export function saveStatusMessage(test: SaveState): string | null {
  return test.saving === 'saving' ? C.saving : test.hasUnsaved ? null : test.saving === 'saved' || test.saving === 'idle' ? C.saved : test.saving === 'error' && !test.stale ? test.errors._section ? C.saveGeneralError : C.saveError : null
}

type Props = { test: ActionTestApi; messageInBlockerList?: boolean }

export function ReadinessReadStatus({ test, messageInBlockerList = false }: Props) {
  const inFlight = useRef(false)
  const [retrying, setRetrying] = useState(false)
  async function retry() {
    if (inFlight.current || test.preflightPending) return
    inFlight.current = true
    setRetrying(true)
    try { await test.refreshPreflight() } finally { inFlight.current = false; setRetrying(false) }
  }
  const read = test.preflightRead ?? (test.preflightError ? readinessRead(test) : undefined)
  return <>
    {read?.message ? <div className="xp-ui-button-group">{!messageInBlockerList ? <span role="alert">{read.message}</span> : null}
      {read.retry ? <Button disabled={retrying || test.preflightPending} onClick={() => { void retry() }}>{C.retry}</Button> : null}</div> : null}
  </>
}

export function SaveStatus(props: Props | { save: SaveState }) {
  const state = 'test' in props ? props.test : props.save
  const message = saveStatusMessage(state)
  return <div className="xp-save-status" aria-live="polite">
    {message ? <span role={state.saving === 'error' ? 'alert' : 'status'}>{message}</span> : null}
    {'test' in props ? <ReadinessReadStatus test={props.test} messageInBlockerList={props.messageInBlockerList} /> : null}
  </div>
}
