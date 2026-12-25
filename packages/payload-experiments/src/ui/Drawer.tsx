'use client'
import { useState, type ReactNode } from 'react'
import { Button } from './Button.js'
import { Dialog, DrawerFooter } from './Dialog.js'
import './ui.css'

/** Native modal drawer: focus trap/restoration and Escape come from Dialog.
 * Dialogs opened from its content confirm in its footer, never as a second modal. */
export function Drawer({ title, closeLabel, onClose, children, actions }: {
  title: string; closeLabel: string; onClose: () => void; children: ReactNode; actions?: ReactNode
}) {
  const [footer, setFooter] = useState<HTMLDivElement | null>(null)
  return <Dialog open title={title} onClose={onClose} closeOnBackdrop className="xp-ui-drawer"
    headerActions={<div className="xp-ui-button-group">{actions}<Button variant="quiet" onClick={onClose}>{closeLabel}</Button></div>}>
    <DrawerFooter.Provider value={footer}><div className="xp-ui-drawer-body">{children}</div></DrawerFooter.Provider>
    <div ref={setFooter} className="xp-ui-drawer-footer" />
  </Dialog>
}
