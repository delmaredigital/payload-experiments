'use client'
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { Button } from '../../ui/Button.js'
import { actionsForTest } from '../../testSurface/copy/actions.js'
import type { ExperimentAction } from '../../testSurface/actions/actions.model.js'

export function TestRowMenu({ name, actions, onSelect }: { name: string; actions: ExperimentAction[]; onSelect: (action: ExperimentAction) => void }) {
  return <RowMenu label={actionsForTest(name)} actions={actions} onSelect={onSelect} />
}

export function RowMenu<T extends Pick<ExperimentAction, 'label' | 'tone' | 'unavailable' | 'hint'> & { id: string }>({
  label, actions, onSelect, disabled = false,
}: { label: string; actions: T[]; onSelect: (action: T) => void
  /** Keeps the trigger in place but unusable, for example while a status change is read. */
  disabled?: boolean }) {
  const root = useRef<HTMLDivElement>(null)
  const menu = useRef<HTMLDivElement>(null)
  const triggerId = useId()
  const menuId = useId()
  const [open, setOpen] = useState(false)
  const startAtEnd = useRef(false)
  const menuItems = () => [...menu.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]') ?? []]
  function close(restoreFocus: boolean) {
    if (restoreFocus) root.current?.querySelector('button')?.focus()
    setOpen(false)
  }
  useEffect(() => { if (disabled) setOpen(false) }, [disabled])
  useLayoutEffect(() => {
    if (!open) return
    const items = menuItems()
    ;(startAtEnd.current ? items.at(-1) : items[0])?.focus()
  }, [open])
  useEffect(() => {
    if (!open) return
    const element = root.current
    if (!element) return
    const doc = element.ownerDocument
    const dismiss = (event: PointerEvent) => {
      if (!element.contains(event.target as Node)) setOpen(false)
    }
    doc.addEventListener('pointerdown', dismiss, true)
    return () => doc.removeEventListener('pointerdown', dismiss, true)
  }, [open])
  return <div className="xp-tests-row-menu" ref={root} onBlur={event => {
    if (open && !event.currentTarget.contains(event.relatedTarget)) close(false)
  }}>
    <Button id={triggerId} className="xp-tests-row-menu-trigger" variant="quiet" size="sm" aria-label={label} disabled={disabled}
      aria-haspopup="menu" aria-expanded={open} aria-controls={open ? menuId : undefined}
      onClick={() => { if (open) close(true); else { startAtEnd.current = false; setOpen(true) } }}
      onKeyDown={event => {
        if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
        event.preventDefault()
        startAtEnd.current = event.key === 'ArrowUp'
        if (open) {
          const items = menuItems()
          ;(startAtEnd.current ? items.at(-1) : items[0])?.focus()
        } else setOpen(true)
      }}>
      <svg width="18" height="18" viewBox="0 0 18 18" fill="currentColor" aria-hidden="true">
        <circle cx="4" cy="9" r="1.3" /><circle cx="9" cy="9" r="1.3" /><circle cx="14" cy="9" r="1.3" />
      </svg>
    </Button>
    {open ? <div id={menuId} ref={menu} role="menu" aria-labelledby={triggerId} className="xp-tests-row-menu-items" onKeyDown={event => {
      const items = menuItems()
      const index = items.findIndex(item => item === event.target)
      const key = event.key
      if (key === 'Tab') { close(true); return }
      if (key === 'Escape') { event.preventDefault(); close(true); return }
      const next = key === 'Home' ? items[0] : key === 'End' ? items.at(-1)
        : key === 'ArrowDown' ? items[(index + 1) % items.length] : key === 'ArrowUp' ? items[(index - 1 + items.length) % items.length]
          : key.length === 1 && key !== ' ' && !event.altKey && !event.ctrlKey && !event.metaKey
            ? [...items.slice(index + 1), ...items.slice(0, index + 1)].find(item => item.textContent?.trim().toLowerCase().startsWith(key.toLowerCase())) : undefined
      if (next) { event.preventDefault(); next.focus() }
    }}>
      {actions.map((action, index) => {
        const detail = action.unavailable ?? action.hint
        const detailId = `${menuId}-${index}`
        return <button key={action.id} type="button" role="menuitem" tabIndex={-1} aria-label={action.label} aria-disabled={action.unavailable ? true : undefined}
          className={`xp-tests-menu-item${action.tone === 'secondary' ? '' : ` xp-tests-menu-item--${action.tone}`}`}
          aria-describedby={detail ? detailId : undefined} onClick={() => {
            if (action.unavailable) return
            close(true)
            onSelect(action)
          }}>
          <span>{action.label}</span>
          {detail ? <span id={detailId} className="xp-ui-help">{detail}</span> : null}
        </button>
      })}
    </div> : null}
  </div>
}
