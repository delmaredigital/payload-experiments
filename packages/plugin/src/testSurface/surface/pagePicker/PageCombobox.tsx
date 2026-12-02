'use client'
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { createApi } from '../../api.js'
import { PAGE_COPY as C, draftPageAddress, lastEditedCopy, noPageMatches, pageCountCopy, pageFieldCopy, pageNotFoundCopy, pageRangeCopy } from '../../copy/pages.js'
import { Button } from '../../../ui/Button.js'
import { TextInput } from '../../../ui/TextInput.js'
import { normalisePath } from '../../../runtime/normalisePath.js'
import type { PagesResult } from '../../../types/endpoints.js'
import type { BlockPageCollection } from '../../../types/surface.js'
import type { TestDocApi } from '../contracts.js'
import { reasonFor } from '../test/fields.js'
import { disabledPageReason, isLatestPageRequest, lastEdited } from './pagePicker.model.js'
import type { PageCollection, PageRow } from './pagePicker.model.js'
import './pagePicker.css'

type Choice = { path: string | null; title?: string; published?: boolean }
const display = (row: Choice) => `${row.title ? `${row.title} · ` : ''}${row.path ?? ''}${row.published === false ? ` · ${C.draft}` : ''}`

type Props = { apiRoute: string; contentLocale?: string } & (
  | { collection: PageCollection; test: TestDocApi; armKey: string; standalone?: boolean }
  | { collection: BlockPageCollection; test?: never; armKey?: never; standalone: true }
)

function RowDetails({ row, reason, editor, now }: { row: PageRow; reason?: string | null; editor: boolean; now: number }) {
  const address = row.address ?? row.path
  const status = row.status ?? (row.published ? 'published' : 'draft')
  const edited = lastEdited(row.updatedAt, now)
  return <>
    <span className="xp-page-option-main">
      <strong>{row.title}</strong>
      <span className="xp-page-option-detail">{address ?? C.noPath}</span>
      {row.draftAddress ? <span className="xp-page-option-detail">{draftPageAddress(row.draftAddress)}</span> : null}
      {reason && (address || reason !== C.noPath) ? <span className="xp-page-option-detail">{reason}</span> : null}
    </span>
    <span className="xp-page-option-meta">
      <span className={`xp-ui-status xp-page-status--${status}`}>{C[status]}</span>
      {edited ? <time className="xp-page-option-detail" dateTime={row.updatedAt}>{lastEditedCopy(edited)}</time> : null}
      {editor && row.editor ? <span className="xp-page-option-detail">{row.editor === 'puck' ? C.puckEditor : C.blocksEditor}</span> : null}
    </span>
  </>
}

/** A shared results list. A page choice saves its address, while the block flow follows an editor link. */
export function PageCombobox({ collection, test, armKey = '', apiRoute, contentLocale, standalone = false }: Props) {
  const api = useMemo(() => createApi(apiRoute, contentLocale), [apiRoute, contentLocale])
  const id = useId()
  const root = useRef<HTMLDivElement>(null)
  const results = useRef<HTMLDivElement>(null)
  const block = !test
  const arm = test?.doc?.arms.find(item => item.key === armKey)
  const target = arm?.pageTarget || ''
  const matches = (path: string | null | undefined) => Boolean(target && path != null && normalisePath(path) === normalisePath(target))
  const remembered = arm && test?.chosenPages[arm.key]
  const chosen = remembered && matches(remembered.path) ? remembered : undefined
  const placement = test?.preflight?.pagePlacements?.find(entry => entry.arm === armKey && entry.collection === collection.slug && entry.id != null && matches(entry.path))
  const resolved = chosen ?? placement
  const needsLookup = Boolean(target && !resolved)
  const lookupKey = JSON.stringify([apiRoute, contentLocale, collection.slug, target])
  const lookups = useRef<Record<string, { row?: PageRow; missing?: boolean } | undefined>>({})
  const [, updateLookup] = useState(0)
  const lookupRevision = useRef(0)
  useEffect(() => {
    if (!needsLookup || lookups.current[lookupKey]) return
    const controller = new AbortController()
    const request = ++lookupRevision.current
    const pending = {}
    const discardPending = () => { if (lookups.current[lookupKey] === pending) delete lookups.current[lookupKey] }
    // Defer dispatch so StrictMode's discarded effect cannot cache an aborted attempt.
    void Promise.resolve().then(async () => {
      if (controller.signal.aborted) return
      lookups.current[lookupKey] = pending
      const result = await api.pages({ collection: collection.slug, path: target }, controller.signal)
      if (controller.signal.aborted || !isLatestPageRequest(request, lookupRevision.current)) { discardPending(); return }
      lookups.current[lookupKey] = result.ok && result.data ? { row: result.data.docs[0], missing: result.data.docs.length === 0 } : {}
      updateLookup(value => value + 1)
    })
    return () => { controller.abort(); discardPending() }
  }, [api, collection.slug, target, lookupKey, needsLookup])
  const lookup = lookups.current[lookupKey]
  const value = resolved ? display(resolved) : !target ? '' : lookup?.missing ? pageNotFoundCopy(target, collection.label) : lookup?.row ? (lookup.row.title ? display(lookup.row) : target) : target
  const currentId = resolved?.id ?? lookup?.row?.id

  const [open, setOpen] = useState(standalone && !target)
  const [previousTarget, setPreviousTarget] = useState(target)
  if (previousTarget !== target) {
    setPreviousTarget(target)
    if (target) setOpen(false)
  }
  const [search, setSearch] = useState('')
  const [q, setQuery] = useState('')
  const [page, setPage] = useState(1)
  const [refresh, setRefresh] = useState(0)
  const [active, setActive] = useState<string>()
  const [settled, setSettled] = useState<{ key: string; data?: PagesResult; receivedAt: number }>()
  const requestKey = JSON.stringify([apiRoute, contentLocale, collection.slug, q, page, refresh])
  const current = search === q && settled?.key === requestKey ? settled : undefined
  const loading = !current
  const error = current && !current.data
  const rows = current?.data?.docs ?? []
  const hasNext = current?.data?.hasNextPage ?? false
  const total = current?.data?.totalDocs
  const first = current?.data?.pagingCounter
  const locked = test && reasonFor(test, 'arms')
  const blocked = Boolean(locked || test?.saving === 'saving')
  const optionKeys = rows.map(row => String(row.id))
  const activeKey = active !== undefined && optionKeys.includes(active) ? active : undefined
  const focusSearch = () => root.current?.querySelector('input')?.focus()

  const reset = () => { setPage(1); setRefresh(value => value + 1); setActive(undefined) }
  const [collectionSlug, setCollectionSlug] = useState(collection.slug)
  if (collectionSlug !== collection.slug) {
    setCollectionSlug(collection.slug)
    setSearch('')
    setQuery('')
    reset()
  }
  const close = () => { setOpen(false); setActive(undefined) }
  const show = (query = '') => {
    if (blocked || open) return
    setSearch(query); setQuery(query); reset(); setOpen(true)
  }

  useEffect(() => {
    if (!standalone) return
    root.current?.querySelector('input')?.focus()
  }, [standalone])

  useEffect(() => {
    if (search === q) return
    const timer = setTimeout(() => { setQuery(search); setPage(1) }, 250)
    return () => clearTimeout(timer)
  }, [search, q])

  useEffect(() => {
    if (!open || block) return
    let lastReturn = -Infinity
    const focus = () => {
      if (document.visibilityState !== 'visible' || Date.now() - lastReturn < 100) return
      lastReturn = Date.now()
      reset()
    }
    const outside = (event: Event) => { if (!root.current?.contains(event.target as Node)) close() }
    window.addEventListener('focus', focus); document.addEventListener('visibilitychange', focus)
    if (!standalone) { document.addEventListener('pointerdown', outside); document.addEventListener('click', outside) }
    return () => {
      window.removeEventListener('focus', focus); document.removeEventListener('visibilitychange', focus)
      document.removeEventListener('pointerdown', outside); document.removeEventListener('click', outside)
    }
  }, [open, block, standalone])

  useEffect(() => {
    if (!open || locked || search !== q) return
    const controller = new AbortController()
    // React can replay an effect on mount. Start only the surviving request.
    void Promise.resolve().then(async () => {
      if (controller.signal.aborted) return
      const result = await api.pages({ collection: collection.slug, q, page, ...(block ? { mode: 'block' } : {}) }, controller.signal)
      if (controller.signal.aborted) return
      setSettled({ key: requestKey, data: result.ok && Array.isArray(result.data?.docs) ? result.data : undefined, receivedAt: Date.now() })
      if (results.current) results.current.scrollTop = 0
    })
    return () => controller.abort()
  }, [api, collection.slug, block, q, search, page, requestKey, open, locked])

  useEffect(() => {
    if (open && activeKey) root.current?.ownerDocument.getElementById(`${id}-option-${activeKey}`)?.scrollIntoView?.({ block: 'nearest' })
  }, [open, activeKey, id])

  const disabled = (row: PageRow) => test ? disabledPageReason(row, armKey, test.doc?.arms ?? [], test.preflight?.pagePlacements, test.chosenPages, collection.label, collection.slug) : null
  const choose = (row: PageRow) => {
    if (blocked || !test || !arm || row.path === null || disabled(row)) return
    void test.choosePage(arm.key, { id: row.id, path: row.path, title: row.title, published: row.published })
    close()
    focusSearch()
  }
  const goToPage = (next: number) => {
    focusSearch()
    setActive(undefined)
    setPage(next)
  }

  const navigateLinks = (event: KeyboardEvent, from: Element | null) => {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
    const links = Array.from(results.current?.querySelectorAll('a') ?? [])
    if (!links.length) return
    event.preventDefault()
    const index = links.findIndex(link => link === from)
    const next = index < 0 ? (event.key === 'ArrowDown' ? 0 : links.length - 1) : index + (event.key === 'ArrowDown' ? 1 : -1)
    if (next < 0) focusSearch()
    else links[Math.min(next, links.length - 1)]?.focus()
  }
  const label = block ? C.search : pageFieldCopy(arm?.label ?? armKey)
  const visible = open && !locked
  return <div ref={root} className={`xp-page-combobox${standalone ? ' xp-page-combobox--standalone' : ''}`}
    onBlur={event => { if (!standalone && !event.currentTarget.contains(event.relatedTarget as Node)) close() }}>
    <TextInput id={id} label={label} type={block ? 'search' : 'text'} role={block ? undefined : 'combobox'} autoComplete="off"
      aria-autocomplete={block ? undefined : 'list'}
      aria-expanded={block ? undefined : visible} aria-controls={visible ? `${id}-list` : undefined}
      aria-activedescendant={!block && visible && activeKey ? `${id}-option-${activeKey}` : undefined}
      placeholder={standalone ? C.searchHint : C.choose} value={open ? search : value} readOnly={blocked} aria-disabled={blocked || undefined}
      aria-describedby={locked ? `${id}-lock` : undefined}
      onClick={() => show()}
      onPaste={event => {
        if (blocked || open) return
        event.preventDefault(); show(event.clipboardData.getData('text/plain'))
      }}
      onChange={event => {
        if (blocked) return
        if (!open) { show((event.nativeEvent as InputEvent).data ?? ''); return }
        setSearch(event.currentTarget.value); reset()
      }}
      onKeyDown={event => {
        if (block) { navigateLinks(event, null); return }
        if (event.key === 'Escape' || event.altKey && event.key === 'ArrowUp') {
          if (open) { event.preventDefault(); close() }
          return
        }
        if (event.key === 'Tab' && !standalone && !hasNext && page === 1 && !error) { close(); return }
        if (blocked) return
        if (!open && event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey) {
          event.preventDefault(); show(event.key); return
        }
        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
          event.preventDefault()
          if (!open) { show(); return }
          const index = activeKey ? optionKeys.indexOf(activeKey) : event.key === 'ArrowDown' ? -1 : optionKeys.length
          setActive(optionKeys[Math.max(0, Math.min(optionKeys.length - 1, index + (event.key === 'ArrowDown' ? 1 : -1)))])
        } else if (visible && activeKey && (event.key === 'Home' || event.key === 'End')) {
          event.preventDefault(); setActive(optionKeys[event.key === 'Home' ? 0 : optionKeys.length - 1])
        } else if (visible && activeKey && event.key === 'Enter' && !event.nativeEvent.isComposing && event.nativeEvent.keyCode !== 229) {
          const row = rows.find(item => String(item.id) === activeKey)
          if (row) { event.preventDefault(); choose(row) }
        }
      }} />
    {locked ? <p id={`${id}-lock`}>{locked}</p> : null}
    {visible ? <div className="xp-page-combobox-popup">
      <div ref={results} className="xp-page-results" aria-busy={loading}>
        <div id={`${id}-list`} role={block ? undefined : 'listbox'} aria-label={block ? undefined : label}>
          {rows.map(row => {
            if (block) return <a className="xp-page-option xp-page-option--link" key={row.id} href={row.editorUrl}
              onKeyDown={event => navigateLinks(event, event.currentTarget)}>
              <RowDetails row={row} editor now={current!.receivedAt} /><span className="xp-page-option-arrow" aria-hidden="true" />
            </a>
            const reason = disabled(row)
            const selected = currentId != null ? String(row.id) === String(currentId) : matches(row.path)
            return <div role="option" id={`${id}-option-${row.id}`} key={row.id} aria-selected={selected} aria-disabled={Boolean(reason) || undefined}
              data-active={activeKey === String(row.id) || undefined} className="xp-page-option" onMouseDown={event => event.preventDefault()} onClick={() => choose(row)}>
              <RowDetails row={row} reason={reason} editor={false} now={current!.receivedAt} />
              {selected ? <span className="xp-page-option-check" aria-hidden="true" /> : null}
            </div>
          })}
        </div>
        {loading ? <div className="xp-page-skeleton" aria-hidden="true"><span /><span /><span /><span /></div>
          : error ? <div className="xp-page-message" role="alert">{C.error}{' '}
            <Button size="sm" onClick={() => { focusSearch(); setRefresh(value => value + 1) }}>{C.retry}</Button>
          </div> : !rows.length ? <p className="xp-page-message" role="status">
            {hasNext || page > 1 ? C.emptyPage : q.trim() ? noPageMatches(q.trim()) : C.empty}
          </p> : null}
      </div>
      <div className="xp-page-pagination">
        <span role="status" className="xp-page-count">{loading ? C.loading : error ? '' :
          first != null && total != null && rows.length ? pageRangeCopy(first, first + rows.length - 1, total) : pageCountCopy(rows.length)}</span>
        {page > 1 || hasNext ? <div className="xp-page-pager">
          <Button size="sm" disabled={page === 1 || loading} onClick={() => goToPage(page - 1)}>{C.previous}</Button>
          <Button size="sm" disabled={!hasNext || loading} onClick={() => goToPage(page + 1)}>{C.next}</Button>
        </div> : null}
      </div>
      {current?.data?.pageLimitReached ? <p className="xp-page-message" role="status">{C.pageLimit}</p> : null}
    </div> : null}
  </div>
}
