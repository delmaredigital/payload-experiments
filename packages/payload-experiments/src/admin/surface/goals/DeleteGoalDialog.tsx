'use client'
import { useRef, useState } from 'react'
import { ConfirmDialog } from '../../../ui/Dialog.js'
import { actionTitle } from '../../../testSurface/copy/actions.js'
import { GOALS_COPY as C } from '../../copy/goals.js'
import { deleteGoal } from './data.js'
import type { Goal } from './goals.model.js'

export function DeleteGoalDialog({ goal, apiRoute, onClose, onDeleted }: {
  goal: Goal; apiRoute: string; onClose(): void; onDeleted(): void
}) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  const inFlight = useRef(false)
  async function remove() {
    if (inFlight.current) return
    inFlight.current = true
    setBusy(true)
    setError(undefined)
    try {
      await deleteGoal(apiRoute, goal.id)
      onDeleted()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : C.deleteError)
      inFlight.current = false
      setBusy(false)
    }
  }
  return <ConfirmDialog open title={actionTitle(C.confirmDelete, goal.name)} onClose={onClose}
    cancelLabel={C.cancel} busy={busy} busyLabel={C.deleting} description={C.deleteBody} error={error}
    confirm={{ label: C.confirmDelete, destructive: true, disabled: busy, onClick: remove }} />
}
