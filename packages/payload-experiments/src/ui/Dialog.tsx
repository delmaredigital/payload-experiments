'use client'
import { createPortal } from 'react-dom'
import { createContext, useContext, useEffect, useId, useLayoutEffect, useRef } from 'react'
import type { ReactNode } from 'react'
import { Button } from './Button.js'
import './ui.css'
const modalBackgrounds = new WeakMap<HTMLElement, { dialogs: number; wasInert: boolean }>()
function inertBackground(dialog: HTMLDialogElement) {
  const elements = [...dialog.ownerDocument.querySelectorAll<HTMLElement>('[data-dialog-background]')]
    .filter(element => !element.contains(dialog))
  for (const element of elements) {
    const state = modalBackgrounds.get(element) ?? { dialogs: 0, wasInert: element.hasAttribute('inert') }
    state.dialogs++
    modalBackgrounds.set(element, state)
    element.setAttribute('inert', '')
  }
  return () => {
    for (const element of elements) {
      const state = modalBackgrounds.get(element)!
      if (--state.dialogs > 0) continue
      if (!state.wasInert) element.removeAttribute('inert')
      modalBackgrounds.delete(element)
    }
  }
}

function focusable(node: HTMLElement): HTMLElement[] {
  return [...node.querySelectorAll<HTMLElement>('button, a[href], input, select, textarea, [tabindex]')].filter(el => {
    if (el.tabIndex < 0 || el.matches(':disabled, input[type="hidden"]') || el.closest('[hidden], [inert]') || el.getAttribute('aria-disabled') === 'true') return false
    for (let parent: HTMLElement | null = el; parent && parent !== node; parent = parent.parentElement) {
      const style = node.ownerDocument.defaultView?.getComputedStyle(parent)
      if (style?.display === 'none' || style?.visibility === 'hidden' || style?.visibility === 'collapse') return false
    }
    return true
  })
}
/** Set by `Drawer`: a dialog opened inside a drawer confirms in the drawer's footer
 * instead of stacking a second modal over it (one layer over the editor). */
export const DrawerFooter = createContext<HTMLElement | null>(null)

function DrawerConfirmation({ footer, initialFocus, children, title, descriptionId, dismissible, onClose }: {
  footer: HTMLElement; initialFocus?: 'cancel'; children: ReactNode; title: string
  descriptionId?: string; dismissible: boolean; onClose: () => void | false
}) {
  const heading = useId()
  const panel = useRef<HTMLElement>(null)
  useLayoutEffect(() => {
    const doc = footer.ownerDocument
    const previous = doc.activeElement as HTMLElement | null
    const scope = previous?.closest<HTMLElement>('[data-dialog-focus-scope]')
    // The drawer's form stays mounted but unreachable until this choice is made.
    const body = footer.parentElement?.querySelector<HTMLElement>(':scope > .xp-ui-drawer-body')
    const wasInert = body?.hasAttribute('inert')
    body?.setAttribute('inert', '')
    const node = panel.current!
    const elements = focusable(node)
    const preferred = initialFocus === 'cancel' ? elements.find(element => element.hasAttribute('data-dialog-cancel')) : undefined
    ;(preferred ?? elements[0] ?? node).focus()
    node.scrollIntoView?.({ block: 'nearest' })
    return () => {
      if (!wasInert) body?.removeAttribute('inert')
      if (previous?.isConnected) previous.focus()
      if (doc.activeElement === doc.body) (scope?.isConnected ? scope : footer.closest<HTMLElement>('dialog'))?.focus()
    }
  }, [footer, initialFocus])
  return createPortal(<section ref={panel} className="xp-ui-drawer-confirm" tabIndex={-1}
    aria-labelledby={heading} aria-describedby={descriptionId} onKeyDown={event => {
      // Escape answers this choice only; it never closes the drawer behind it.
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopPropagation()
      if (dismissible) onClose()
    }}>
    <h2 id={heading}>{title}</h2>{children}
  </section>, footer)
}

/** Native modal stays in its rendering document, including a Puck canvas iframe.
 * `initialFocus="cancel"` targets the focusable control marked `data-dialog-cancel`.
 */
export function Dialog({ open, title, descriptionId, onClose, children, dismissible = true, initialFocus, className = '', headerActions, closeOnBackdrop = false }: { open: boolean; className?: string; headerActions?: ReactNode; closeOnBackdrop?: boolean; dismissible?: boolean; initialFocus?: 'cancel'; title: string; descriptionId?: string; onClose: () => void | false; children: ReactNode }) {
  const footer = useContext(DrawerFooter)
  const ref = useRef<HTMLDialogElement>(null)
  const heading = useId()
  const backdropPress = useRef(false)
  const onBackdrop = (event: { target: EventTarget | null; clientX: number; clientY: number }) => {
    const node = ref.current
    if (!node || event.target !== node) return false
    const rect = node.getBoundingClientRect()
    return event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom
  }
  const closeRequested = useRef(false)
  const requestClose = () => {
    if (!open || !dismissible || closeRequested.current) return
    if (onClose() !== false) closeRequested.current = true
  }
  useEffect(() => {
    const node = ref.current
    if (!node || !open) return
    const doc = node.ownerDocument
    const previous = doc.activeElement as HTMLElement | null
    const scope = previous?.closest<HTMLElement>('[data-dialog-focus-scope]')
    closeRequested.current = false
    // Observe before overlay portals stop pointerdown during ancestor capture.
    const down = (event: PointerEvent) => { backdropPress.current = onBackdrop(event) }
    const up = (event: PointerEvent) => { if (!onBackdrop(event)) backdropPress.current = false }
    const cancel = () => { backdropPress.current = false }
    doc.addEventListener('pointerdown', down, true)
    doc.addEventListener('pointerup', up, true)
    doc.addEventListener('pointercancel', cancel, true)
    node.showModal()
    const restoreBackground = inertBackground(node)
    const elements = focusable(node)
    const preferred = initialFocus === 'cancel' ? elements.find(element => element.hasAttribute('data-dialog-cancel')) : undefined
    ;(preferred ?? elements[0] ?? node).focus()
    return () => {
      doc.removeEventListener('pointerdown', down, true)
      doc.removeEventListener('pointerup', up, true)
      doc.removeEventListener('pointercancel', cancel, true)
      restoreBackground()
      node.close()
      if (previous?.isConnected) previous.focus()
      if (doc.activeElement === doc.body && scope?.isConnected) {
        const fallback = scope.querySelector<HTMLElement>('[data-dialog-focus-fallback]') ?? scope
        fallback.focus()
      }
    }
  }, [open, initialFocus])
  if (footer) return open ? <DrawerConfirmation footer={footer} title={title} descriptionId={descriptionId}
    initialFocus={initialFocus} dismissible={dismissible} onClose={onClose}>{children}</DrawerConfirmation> : null
  return <dialog ref={ref} aria-labelledby={heading} aria-describedby={descriptionId} className={`xp-ui-dialog ${className}`} tabIndex={-1} onCancel={event => { if (event.target !== event.currentTarget) return; event.preventDefault(); requestClose() }}
    onClick={event => {
      const startedOnBackdrop = backdropPress.current
      backdropPress.current = false
      if (closeOnBackdrop && startedOnBackdrop && onBackdrop(event)) requestClose()
    }}
    onKeyDown={event => {
      if (event.defaultPrevented) return
      if (event.key === 'Escape') { event.preventDefault(); requestClose(); return }
      if (event.key !== 'Tab') return
      const node = event.currentTarget
      const elements = focusable(node)
      const first = elements[0], last = elements.at(-1), active = node.ownerDocument.activeElement
      if (!first) { event.preventDefault(); node.focus() }
      else if (event.shiftKey && (active === first || active === node)) { event.preventDefault(); last?.focus() }
      else if (!event.shiftKey && (active === last || active === node)) { event.preventDefault(); first.focus() }
    }}>{headerActions ? <header className="xp-ui-dialog-header"><h2 id={heading}>{title}</h2>{headerActions}</header> : <h2 id={heading}>{title}</h2>}{children}</dialog>
}

export function ConfirmDialog({ open = true, title, description, children, error, busy = false, busyLabel, cancelLabel, onClose, confirm, secondaryAction }: {
  open?: boolean; title: string; description?: ReactNode; children?: ReactNode; error?: string | null; busy?: boolean; busyLabel?: string
  cancelLabel: string; onClose: () => void; secondaryAction?: ReactNode
  confirm?: { label: string; onClick: () => void | Promise<void>; disabled?: boolean; destructive?: boolean }
}) {
  const pending = useRef(false)
  const descriptionId = useId()
  function close() {
    if (busy) return false as const
    onClose()
  }
  async function submit() {
    if (!confirm || confirm.disabled || busy || pending.current) return
    pending.current = true
    try { await confirm.onClick() }
    finally { pending.current = false }
  }
  return <Dialog open={open} title={title} descriptionId={open && description ? descriptionId : undefined} initialFocus="cancel" dismissible={!busy} onClose={close}>
    {open ? <>
      {description ? typeof description === 'string' ? <p id={descriptionId}>{description}</p> : <div id={descriptionId}>{description}</div> : null}
      {children}
      {busy && busyLabel ? <p role="status">{busyLabel}</p> : null}
      {error ? <p role="alert" className="xp-ui-error">{error}</p> : null}
      <div className="xp-ui-button-group xp-ui-confirm-actions">
        <Button data-dialog-cancel aria-disabled={busy || undefined} onClick={close}>{cancelLabel}</Button>
        {secondaryAction}
        {/* Confirm irreversible actions with the destructive button variant. */}
        {confirm ? <Button variant={confirm.destructive ? 'danger' : 'primary'} disabled={confirm.disabled && !busy}
          aria-busy={busy || undefined} aria-disabled={busy || confirm.disabled || undefined} onClick={() => void submit()}>{confirm.label}</Button> : null}
      </div>
    </> : null}
  </Dialog>
}
