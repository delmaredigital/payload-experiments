import { checkArms } from '../../collections/experiments/armInvariants.js'
import { issueMessage } from '../../arms/copy.js'
import { addVariant, balanceWeight, removeArm, splitEvenly, totalWeight, withSlotsFor } from '../../arms/model.js'
import { XP_IF_UPDATED_AT_HEADER } from '../../constants.js'
import type { Arm, ArmKey } from '../../types/contracts.js'
import type { ArmSlot } from '../../types/puck.js'
import { slotLabels } from '../copy.js'
import type { EditorExperiment } from './editor.model.js'
import { editorCopy, writeRefusal } from './copy.js'
import { displayStatus } from '../../testSurface/labels.js'

export class ArmWriteError extends Error {}

/** Refuse obsolete intents before a no-op can become a successful PATCH. */
export function removeVersionArms(arms: Arm[], key: ArmKey): Arm[] {
  if (!arms.some(arm => arm.key === key && arm.kind !== 'control')) throw new ArmWriteError(editorCopy.staleEdit)
  return splitEvenly(removeArm(arms, key))
}
export function addVersionArms(arms: Arm[]): Arm[] {
  const next = addVariant(arms, 'block')
  if (next.length === arms.length) throw new ArmWriteError(editorCopy.staleEdit)
  return next
}
export function setVersionTraffic(arms: Arm[], key: ArmKey, weight: number): Arm[] {
  if (!arms.some(arm => arm.key === key) || arms.length < 2) throw new ArmWriteError(editorCopy.staleEdit)
  return balanceWeight(arms, key, weight)
}
export function renameVersionArms(arms: Arm[], key: ArmKey, label: string): Arm[] {
  if (!arms.some(arm => arm.key === key)) throw new ArmWriteError(editorCopy.staleEdit)
  return arms.map(arm => arm.key === key ? { ...arm, label } : arm)
}
export function addLeftoverArms(arms: Arm[], slot: ArmSlot): Arm[] {
  if (slot === 'control' || arms.some(arm => arm.key === slot) || !arms.some(arm => arm.kind === 'control') || arms.filter(arm => arm.kind === 'variant').length >= 3) throw new ArmWriteError(editorCopy.staleEdit)
  const next = [...arms]
  const holdout = next.findIndex(arm => arm.kind === 'holdout')
  next.splice(holdout < 0 ? next.length : holdout, 0, { key: slot, slot, kind: 'variant', label: slotLabels[slot], weight: 0 })
  return next
}

type WritableExperiment = EditorExperiment & { arms: Arm[]; updatedAt: string }
export async function readExperiment(url: string, signal?: AbortSignal): Promise<EditorExperiment> {
  const response = await fetch(url, { credentials: 'include', cache: 'no-store', ...(signal ? { signal } : {}) })
  if (!response.ok) throw new ArmWriteError(writeRefusal(undefined, response.status))
  const doc: unknown = await response.json().catch(() => undefined)
  if (!doc || typeof doc !== 'object') throw new ArmWriteError(editorCopy.writeUnreadable)
  const value = doc as WritableExperiment
  if (typeof value.name !== 'string' || typeof value.status !== 'string' || typeof value.updatedAt !== 'string' || !value.updatedAt ||
    !Array.isArray(value.arms) || !value.arms.length || value.arms.some(arm => !arm || typeof arm !== 'object' ||
      !Object.hasOwn(editorCopy.labels, arm.key) && arm.key !== 'holdout' || !['control', 'variant', 'holdout'].includes(arm.kind) ||
      typeof arm.label !== 'string' || typeof arm.weight !== 'number' || !Number.isFinite(arm.weight))) throw new ArmWriteError(editorCopy.writeUnreadable)
  if (!['draft', 'stopped', 'running', 'paused', 'decided', 'archived'].includes(value.status)) throw new ArmWriteError(editorCopy.lockedGeneric)
  return value
}

/** Each intent is applied to a fresh document, guarded by the collection's compare-and-set header. */
export async function writeArms(url: string, transform: (arms: Arm[]) => Arm[], publish: (doc: EditorExperiment) => EditorExperiment | void, { draftOnly = false }: { draftOnly?: boolean } = {}): Promise<Arm[]> {
  const fresh = await readExperiment(`${url}?depth=0`) as WritableExperiment
  const accepted = publish(fresh) ?? fresh
  // A later cache read can supersede this baseline before this GET finishes.
  if (accepted.updatedAt !== fresh.updatedAt) throw new ArmWriteError(editorCopy.staleEdit)
  if (draftOnly && fresh.status !== 'draft') throw new ArmWriteError(editorCopy.draftOnly)
  if (fresh.status !== 'draft' && fresh.status !== 'stopped') {
    const status = displayStatus(fresh)
    throw new ArmWriteError(status === 'draft' || status === 'stopped' ? editorCopy.lockedGeneric : editorCopy.locked[status])
  }
  if (!fresh.updatedAt || !Array.isArray(fresh.arms)) throw new ArmWriteError(editorCopy.writeUnreadable)
  const arms = withSlotsFor(transform(fresh.arms), 'block')
  const issue = checkArms(arms, 'block')[0]
  if (issue) throw new ArmWriteError(issueMessage(issue, totalWeight(arms), arms.find(arm => arm.kind === 'control')?.label))
  if (arms.some(arm => !arm.label.trim())) throw new ArmWriteError(editorCopy.emptyLabel)
  const response = await fetch(url, {
    method: 'PATCH', credentials: 'include', headers: { 'Content-Type': 'application/json', [XP_IF_UPDATED_AT_HEADER]: fresh.updatedAt },
    body: JSON.stringify({ arms }),
  })
  const body = await response.json().catch(() => undefined) as { doc?: EditorExperiment; errors?: Array<{ code?: string }> } | undefined
  if (!response.ok) {
    const codes = Array.isArray(body?.errors) ? body.errors : []
    const stale = response.status === 409 && codes.some(error => error?.code === 'stale-edit')
    if (response.status === 409 || response.status === 403) {
      try { publish(await readExperiment(`${url}?depth=0`)) } catch { /* Keep the mapped stale refusal even if the recovery read fails. */ }
    }
    throw new ArmWriteError(stale ? editorCopy.staleEdit : writeRefusal(codes[0]?.code, response.status))
  }
  // A successful PATCH is applied even when its response body is unavailable.
  publish(body?.doc ?? { ...fresh, arms })
  return arms
}
