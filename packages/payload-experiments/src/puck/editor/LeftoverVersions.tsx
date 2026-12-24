'use client'
import { useState } from 'react'
import type { ArmSlot } from '../../types/puck.js'
import { Button } from '../../ui/Button.js'
import { ConfirmDialog } from '../../ui/Dialog.js'
import { slotLabels } from '../copy.js'
import { editorCopy as C } from './copy.js'
import type { EditorExperiment } from './editor.model.js'
import { tabsFor } from './editor.model.js'
import { VersionCard, type ArmWrites } from './VersionBuilder.js'
import { addLeftoverArms } from './armWrites.js'

/** Page content stays editable even when it does not belong to the selected test. */
export function LeftoverVersions({ slots, experiment, writes, canManage, countBlocks, onDelete, onSelect, active, dragging }: {
  active: ArmSlot; dragging: boolean; slots: ArmSlot[]; experiment: EditorExperiment; writes: ArmWrites; canManage: boolean
  countBlocks: (slot: ArmSlot) => number; onDelete: (slot: ArmSlot) => void; onSelect: (slot: ArmSlot) => void
}) {
  const [deleting, setDeleting] = useState<ArmSlot | null>(null)
  const versions = new Intl.ListFormat('en', { style: 'long', type: 'conjunction' }).format(tabsFor(experiment).map(tab => tab.label))
  const notice = (slot: ArmSlot) => <VersionCard key={slot} label={C.outsideTest(slotLabels[slot])} openLabel={slotLabels[slot]} active={active === slot} dragging={dragging} onSelect={() => onSelect(slot)}>
    <strong className="xp-slot-version-label">{C.outsideTest(slotLabels[slot])}</strong>
    <p className="xp-ui-help xp-slot-version-help">{C.orphan(slotLabels[slot], versions)}</p>
    <div className="xp-slot-version-actions">
      {canManage && experiment.status === 'draft' ? <Button size="sm" aria-disabled={writes.busy || undefined} onClick={async () => {
        if (writes.busy) return
        const saved = await writes.write(arms => addLeftoverArms(arms, slot), { draftOnly: true, errorKey: `leftover:${slot}` })
        if (saved) onSelect(slot)
      }}>{C.addLeftover}</Button> : null}
      <Button size="sm" onClick={event => { event.currentTarget.focus(); setDeleting(slot) }}>{C.deleteContent}</Button>
    </div>
  </VersionCard>
  return <>
    {slots.map(notice)}
    {deleting ? <ConfirmDialog title={C.deleteContentTitle(slotLabels[deleting], experiment.name)} onClose={() => setDeleting(null)}
      description={C.deleteContentHelp(slotLabels[deleting], countBlocks(deleting))}
      cancelLabel={C.cancel} confirm={{ label: C.deleteContent, destructive: true, onClick: () => { onDelete(deleting); setDeleting(null) } }} /> : null}
  </>
}
