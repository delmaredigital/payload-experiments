'use client'
import { createPortal } from 'react-dom'
import { createContext, useContext, useEffect, useId, useLayoutEffect, useRef } from 'react'
import type { ReactNode } from 'react'
import { Button } from './Button.js'
import './ui.css'
// One count per element, shared by modal backgrounds and drawer confirmations, so
// overlapping layers never re-enable an element another layer still pauses.
const inertCounts = new WeakMap<HTMLElement, { layers: number; wasInert: boolean }>()
function inertAll(elements: HTMLElement[]) {
  for (const element of elements) {
    const state = inertCounts.get(element) ?? { layers: 0, wasInert: element.hasAttribute('inert') }
    state.layers++
    inertCounts.set(element, state)
    element.setAttribute('inert', '')
  }
  return () => {
    for (const element of elements) {
      const state = inertCounts.get(element)!
      if (--state.layers > 0) continue
      if (!state.wasInert) element.removeAttribute('inert')
      inertCounts.delete(element)
    }
  }
}
function inertBackground(dialog: HTMLDialogElement) {
  return inertAll([...dialog.ownerDocument.querySelectorAll<HTMLElement>('[data-dialog-background]')]
    .filter(element => !element.contains(dialog)))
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

/** Open confirmation panels per drawer `<dialog>`, newest last. While one is open the
 * drawer's own close requests answer the panel instead of closing the drawer. */
const drawerPanels = new WeakMap<Element, Array<{ current: { dismissible: boolean; onClose: () => void | false } }>>()
export function drawerPanelOpen(drawer: Element | null | undefined) {
  return !!drawer && !!drawerPanels.get(drawer)?.length
}

function DrawerConfirmation({ footer, initialFocus, children, title, descriptionId, dismissible, onClose }: {
  footer: HTMLElement; initialFocus?: 'cancel'; children: ReactNode; title: string
  descriptionId?: string; dismissible: boolean; onClose: () => void | false
}) {
  const heading = useId()
  const panel = useRef<HTMLElement>(null)
  const latest = useRef({ dismissible, onClose })
  latest.current = { dismissible, onClose }
  useLayoutEffect(() => {
    const doc = footer.ownerDocument
    const previous = doc.activeElement as HTMLElement | null
    const scope = previous?.closest<HTMLElement>('[data-dialog-focus-scope]')
    const drawer = footer.closest('dialog')
    // Everything in the drawer except this choice (its header and form) stays mounted but
    // unreachable until the choice is made.
    const paused = [...(footer.parentElement?.children ?? [])].filter((element): element is HTMLElement => element !== footer)
    const restore = inertAll(paused)
    const entry = latest
    if (drawer) drawerPanels.set(drawer, [...(drawerPanels.get(drawer) ?? []), entry])
    const body = paused.find(element => element.classList.contains('xp-ui-drawer-body'))
    const node = panel.current!
    const elements = focusable(node)
    const preferred = initialFocus === 'cancel' ? elements.find(element => element.hasAttribute('data-dialog-cancel')) : undefined
    // Start at the top: the title and consequence read first, and the actions stay pinned in view.
    ;(preferred ?? elements[0] ?? node).focus({ preventScroll: true })
    footer.scrollTop = 0
    return () => {
      if (drawer) {
        const rest = (drawerPanels.get(drawer) ?? []).filter(item => item !== entry)
        if (rest.length) drawerPanels.set(drawer, rest); else drawerPanels.delete(drawer)
      }
      restore()
      if (previous?.isConnected) previous.focus()
      // The panel may still be attached while React unmounts it; focus inside it is leaving too.
      const active = doc.activeElement
      if (active && active !== doc.body && active !== drawer && !node.contains(active)) return
      // The trigger is gone. Land in the form, as the native path does, never on the drawer
      // itself, where focus has no place in the content and Tab starts over from the header.
      const region = scope?.isConnected ? scope : body
      const fallback = region?.querySelector<HTMLElement>('[data-dialog-focus-fallback]')
        ?? (region === body ? body?.querySelector<HTMLElement>('h1, h2, h3') : null) ?? region
      if (fallback && fallback.tabIndex < 0 && !fallback.hasAttribute('tabindex')) fallback.setAttribute('tabindex', '-1')
      fallback?.focus()
    }
  }, [footer, initialFocus])
  return createPortal(<section ref={panel} className="xp-ui-drawer-confirm" role="alertdialog" tabIndex={-1}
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
  const requestClose = (from: 'escape' | 'backdrop') => {
    if (!open) return
    // A drawer with an open confirmation: Escape answers the confirmation, a backdrop press does nothing.
    const panel = ref.current ? drawerPanels.get(ref.current)?.at(-1)?.current : undefined
    if (panel) { if (from === 'escape' && panel.dismissible) panel.onClose(); return }
    if (!dismissible || closeRequested.current) return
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
  // Panel mode: the drawer owns the layer, so `className`, `headerActions` and `closeOnBackdrop` are not used.
  if (footer) return open ? <DrawerConfirmation footer={footer} title={title} descriptionId={descriptionId}
    initialFocus={initialFocus} dismissible={dismissible} onClose={onClose}>{children}</DrawerConfirmation> : null
  return <dialog ref={ref} aria-labelledby={heading} aria-describedby={descriptionId} className={`xp-ui-dialog ${className}`} tabIndex={-1} onCancel={event => { if (event.target !== event.currentTarget) return; event.preventDefault(); requestClose('escape') }}
    onClick={event => {
      const startedOnBackdrop = backdropPress.current
      backdropPress.current = false
      if (closeOnBackdrop && startedOnBackdrop && onBackdrop(event)) requestClose('backdrop')
    }}
    onKeyDown={event => {
      if (event.defaultPrevented) return
      if (event.key === 'Escape') { event.preventDefault(); requestClose('escape'); return }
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
