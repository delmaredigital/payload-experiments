'use client'

import { createPortal } from 'react-dom'
import { createUsePuck, useGetPuck, FieldGroup, type ComponentConfig } from '@puckeditor/core'
import { useCallback, useEffect, useId, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import type { ArmSlot, ExperimentRef, ExperimentSlotProps } from '../../types/puck.js'
import { defaultArms } from '../../arms/model.js'
import { BLOCK_SLOTS } from '../../blocks/model.js'
import { publishOutlineVersion } from './outlineVersion.js'
import { LeftoverVersions } from './LeftoverVersions.js'
import type { Arm, ArmKey, DocId } from '../../types/contracts.js'
import { Button } from '../../ui/Button.js'
import { useScheduleClock } from '../../testSurface/format/useScheduleClock.js'
import { scheduleStatus } from '../../testSurface/format/scheduleStatus.js'
import { StatusChip } from '../../ui/StatusChip.js'
import { Banner } from '../../ui/Banner.js'
import { Tabs } from '../../ui/Tabs.js'
import { ConfirmDialog, Dialog } from '../../ui/Dialog.js'
import { accentVariables, deriveAccent, validateAccent } from '../../ui/accent.js'
import { ExperimentPicker } from '../ExperimentPicker.js'
import { TestSidebarField, useSidebarTargets } from './sidebar.js'
import { documentChanged, readPreflight, statusOrRoundChanged } from '../../testSurface/readPreflight.js'
import { classifyReadinessRead, type ReadinessRead } from '../../testSurface/readinessRead.js'
import { READINESS_COPY } from '../../testSurface/copy/readiness.js'
import { TEST_PAGE } from '../../testSurface/copy/testPage.js'
import { lockedReason } from '../../testSurface/lockedNotice.model.js'
import { EDITABLE_BY_STATUS } from '../../collections/experiments/editability.js'
import { useOnTestReturn } from '../../testSurface/useOnTestReturn.js'
import { useReadinessPolling } from '../../testSurface/useReadinessPolling.js'
import { PlacementNotice } from './PlacementNotice.js'
import { QuickTestActions, quickTestActions } from './QuickTestActions.js'
import type { ActionTestApi, BlockVersionContent } from '../../testSurface/surface/contracts.js'
import type { TestDocument } from '../../testSurface/surface/testDocument.model.js'
import { BlockerList } from '../../testSurface/surface/readiness/BlockerList.js'
import { resolvePuckRoutes, type PuckRoutes } from '../routes.js'
import { PuckHostProvider, usePuckRoutes } from '../hostContext.js'
import { pickerCopy, slotLabels } from '../copy.js'
import { experimentSlotDefaultProps, experimentSlotFields, experimentSlotLabel } from '../slotConfig.js'
import { armsFromBlock, bannerFor, currentPuckDocument, isSharedTest, tabsFor, type EditorExperiment } from './editor.model.js'
import { cloneSlot, countSlotBlocks } from './cloneSlot.js'
import { openCreateExperimentDrawer } from './CreateExperimentDrawer.js'
import { editorCopy } from './copy.js'
import { nestedTestLabel, nearestOuterTest } from '../nestedTests.js'
import { experimentClipboard } from './blockClipboard.js'
import { acquireArms, loadArms, publishExperiment, useArms } from './armsCache.js'
import { AddVariant, RemoveVersion, VersionCard, VersionName, VersionWeights, VersionLock, useArmWrites, type NameEdit, type WeightEdits } from './VersionBuilder.js'
import { ResultsReadout } from './ResultsReadout.js'
import { EditorControls } from './EditorControls.js'
import { acquirePlacements, cachedPreflight, cachedReadinessRead, placementsPending, placementsBlocking, placementReadError, invalidatePlacements, refreshPlacements, focusPlacements } from './placementsCache.js'
import { sidebarReadinessBlockers, editorPlacementMessage, editorNestedChecks } from '../../testSurface/surface/editorPlacement.js'
import { editorContentNotice, pageReadinessContext } from '../../testSurface/surface/readiness/readiness.model.js'
import type { PreflightResult } from '../../types/endpoints.js'
import { localPlacements, localBlockVisibility, localNestedTests } from './localPlacements.js'
import { usePageSaveReadiness } from './usePageSaveReadiness.js'
import { usePlacementNotice } from './usePlacementNotice.js'
import { notifyTestDocument } from '../../testSurface/surface/watchTestDocument.js'
import { useEditorSurface } from './editorSurface.js'
import { createBlockTest, CreateRefused } from './createTest.js'
import { ConfigureTestControl, openConfigureTestDrawer } from './ConfigureTestDrawer.js'
import './editor.css'

const usePuckSelector = createUsePuck()
type RenderProps = Parameters<ComponentConfig<ExperimentSlotProps>['render']>[0]

function versionContentKey(state: ReturnType<ReturnType<typeof useGetPuck>>, id: DocId, sourceId: string): string {
  const blocks = localPlacements(state.appState.data).get(String(id))
  // Placement discovery also walks props that Puck may not index as editable slots.
  const items = Array.from(blocks ?? []).filter(blockId => state.getSelectorForId(blockId)).map(blockId => state.getItemById(blockId))
  if (!items.length && state.getSelectorForId(sourceId)) {
    const source = state.getItemById(sourceId)
    // A hidden block still has editable content even without a visible placement.
    if (source && String(source.props.experiment?.id) === String(id)) items.push(source)
  }
  if (!items.length) return ''
  return BLOCK_SLOTS.map(slot => {
    const filled = items.filter(item => {
      const content: unknown = item?.props[slot]
      return Array.isArray(content) && content.length > 0
    }).length
    return filled === items.length ? 'filled' : filled > 0 ? 'partial' : 'empty'
  }).join(',')
}

function readVersionContent(key: string): BlockVersionContent | undefined {
  if (!key) return
  const states = key.split(',') as Array<BlockVersionContent[ArmSlot]>
  return Object.fromEntries(BLOCK_SLOTS.map((slot, index) => [slot, states[index]]))
}

class TestReadError extends Error {
  constructor(readonly status: number) { super('load') }
}

function isExperiment(value: unknown): value is EditorExperiment {
  if (!value || typeof value !== 'object') return false
  const doc = value as Record<string, unknown>
  return typeof doc.name === 'string' && typeof doc.status === 'string' && Object.hasOwn(pickerCopy.statuses, doc.status) &&
    Array.isArray(doc.arms) && doc.arms.every(arm => arm && typeof arm === 'object' &&
      (Object.hasOwn(editorCopy.labels, arm.key) || arm.key === 'holdout') &&
      ['control', 'variant', 'holdout'].includes(arm.kind) && typeof arm.label === 'string')
}

function SidebarMore({ children }: { children: ReactNode }) {
  const id = useId()
  const [open, setOpen] = useState(false)
  return <div className="xp-slot-more">
    <Button variant="quiet" size="sm" aria-expanded={open} aria-controls={id} onClick={() => setOpen(current => !current)}>
      {editorCopy.moreGroup}
      <svg width="12" height="12" viewBox="0 0 12 12" fill="none" aria-hidden="true">
        <path d="M2.5 4.5 6 8l3.5-3.5" stroke="currentColor" strokeWidth="1.5" />
      </svg>
    </Button>
    <div id={id} hidden={!open}>{children}</div>
  </div>
}

function EditorRender(props: RenderProps & { accent?: ReturnType<typeof deriveAccent> }) {
  const getPuck = useGetPuck()
  const sidebar = useSidebarTargets(props.id)
  const { admin, api } = usePuckRoutes()
  const access = useEditorSurface(api)
  // The neutral Puck surface can read an explicit editing locale from the admin URL.
  // Without localization or a known locale, omit it and use the server default.
  const contentLocale = access.surface?.contentLanguageLabels?.length ? new URLSearchParams(window.location.search).get('locale') || undefined : undefined
  const root = useRef<HTMLElement>(null)
  const loadTest = useRef<() => Promise<void>>(undefined)
  const readTest = useCallback(() => { void loadTest.current?.() }, [])
  const [mode, setMode] = useState<'light' | 'dark'>('light')
  useEffect(() => {
    const node = root.current
    if (!node || !props.accent) return
    const update = () => setMode(node.closest('[data-theme="dark"], .dark') ? 'dark' : 'light')
    update()
    const observer = new MutationObserver(update)
    for (let ancestor = node.parentElement; ancestor; ancestor = ancestor.parentElement) {
      observer.observe(ancestor, { attributes: true, attributeFilter: ['class', 'data-theme'] })
    }
    return () => observer.disconnect()
  }, [props.accent])
  const experimentId = props.experiment?.id
  const bindingKey = JSON.stringify([api, props.id, experimentId])
  const binding = useRef({ key: bindingKey, live: true })
  binding.current.key = bindingKey
  useEffect(() => { binding.current.live = true; return () => { binding.current.live = false } }, [])
  const isCurrentBinding = () => binding.current.live && binding.current.key === bindingKey
  const knownArms = useArms(experimentId)
  const [preflight, setPreflight] = useState<{ id: typeof experimentId; value?: PreflightResult; pending: boolean; blocking: boolean }>()
  const [placements, setPlacements] = useState<{ id: typeof experimentId; value: PreflightResult['placements'] | undefined }>()
  const [loaded, setLoaded] = useState<{ id: typeof experimentId; doc?: EditorExperiment; error?: boolean; forbidden?: boolean; missing?: boolean; shared?: boolean; read?: ReadinessRead }>()
  const [documentPending, setDocumentPending] = useState(false)
  const documentFailures = useRef({ key: bindingKey, failures: 0 })
  if (documentFailures.current.key !== bindingKey) documentFailures.current = { key: bindingKey, failures: 0 }
  useOnTestReturn(readTest, experimentId !== undefined)
  useReadinessPolling(loaded?.id === experimentId ? loaded?.read : undefined, readTest, true, documentPending)
  const [active, setActive] = useState<{ id: typeof experimentId; slot: ArmSlot }>()
  const [choosing, setChoosing] = useState(false)
  const [clearError, setClearError] = useState<{ key: string; message: string } | null>(null)
  const setupBusy = useRef(false)
  const [settingUp, setSettingUp] = useState(false)
  const [setupError, setSetupError] = useState('')
  const configuration = useRef<{ id: DocId; drawer: ReturnType<typeof openConfigureTestDrawer> }>(undefined)
  useEffect(() => () => configuration.current?.drawer.close(), [])
  const creation = useRef<ReturnType<typeof openCreateExperimentDrawer>>(undefined)
  useEffect(() => () => creation.current?.closeIfIdle(), [])
  // A non-empty variant is only overwritten after an explicit second confirmation.
  const [copyConfirmation, setCopyConfirmation] = useState<{ key: string; slot: ArmSlot } | null>(null)
  const confirming = copyConfirmation?.key === bindingKey ? copyConfirmation.slot : undefined
  // A Remove refusal stays with its open dialog, even if the version disappears or the test locks.
  // Close on a binding change, Cancel/Escape, or success; only then discard its refusal.
  // Split/Add refusals survive the locking read, then clear on a later status change;
  // Add also clears when three variants leave no room for another version.
  const [removing, setRemoving] = useState<{ key: string; arm: EditorExperiment['arms'][number] } | null>(null)
  const pageTitle = usePuckSelector(state => typeof state.appState.data.root.props?.title === 'string' ? state.appState.data.root.props.title : '')
  // Selection only changes the chrome's appearance; actions always resolve this block by id.
  const dragging = usePuckSelector(state => state.appState.ui?.isDragging ?? false)
  const isSelected = usePuckSelector(state => state.selectedItem?.props.id === props.id)
  const originalEmpty = usePuckSelector(state => {
    const content: unknown = state.getItemById(props.id)?.props.control
    return !Array.isArray(content) || content.length === 0
  })
  const testVersions = (knownArms?.arms.length ? knownArms.arms : undefined) ?? (loaded?.id === experimentId ? loaded?.doc?.arms.map(arm => arm.key) : undefined)
  const orphanSlots = usePuckSelector(state => {
    const item = state.getItemById(props.id)
    return (['variantA', 'variantB', 'variantC'] as const).filter(slot => {
      const content: unknown = item?.props[slot]
      return testVersions && !testVersions.includes(slot) && Array.isArray(content) && content.length > 0
    }).join(',')
  }).split(',').filter(Boolean) as ArmSlot[]

  useEffect(() => experimentId === undefined ? undefined : acquireArms(experimentId), [experimentId, api])

  useEffect(() => {
    if (experimentId === undefined) return
    const controller = new AbortController()
    let current = true
    let request = 0
    async function load() {
      const revision = ++request
      setDocumentPending(true)
      try {
        const doc = await loadArms(experimentId!, async signal => {
          const { response, body } = await readPreflight(boundedSignal => fetch(`${api}/xp-experiments/${encodeURIComponent(experimentId!)}?depth=0`, {
            credentials: 'include', cache: 'no-store', signal: boundedSignal,
          }), signal)
          if (!response.ok) throw new TestReadError(response.status)
          const doc: unknown = body
          if (!isExperiment(doc)) throw new Error('document')
          return doc
        }, controller.signal)
        if (current && revision === request) {
          documentFailures.current.failures = 0
          setLoaded(value => ({ id: experimentId, doc, shared: value?.id === experimentId ? value?.shared : undefined }))
        }
      } catch (cause) {
        if (current && revision === request) {
          const read = classifyReadinessRead(cause instanceof TestReadError ? cause.status : 0, undefined, ++documentFailures.current.failures, { kind: 'document', surface: 'editor' })
          const forbidden = read.loadState === 'forbidden'
          const missing = read.loadState === 'missing'
          setLoaded(value => !forbidden && !missing && value && value.id === experimentId && value.doc
            ? { ...value, read }
            : { id: experimentId, read, forbidden, missing, error: !forbidden && !missing, shared: value?.id === experimentId ? value?.shared : undefined })
        }
      } finally { if (current && revision === request) setDocumentPending(false) }
    }
    loadTest.current = load
    void load()
    return () => { current = false; controller.abort(); loadTest.current = undefined }
  }, [experimentId, api])

  const cachedExperiment = loaded?.id === experimentId && !loaded?.forbidden && !loaded?.missing ? knownArms?.doc : undefined
  const status = cachedExperiment?.status ?? (loaded?.id === experimentId ? loaded?.doc?.status : undefined)
  useEffect(() => {
    if (experimentId === undefined || !status || !access.surface?.canManage) return
    const release = acquirePlacements(api, experimentId, placements => {
      // Retain guidance only while revalidating; failures must show their own message.
      setPlacements(current => placements === undefined && placementsPending(api, experimentId, contentLocale) && current?.id === experimentId ? current : { id: experimentId, value: placements })
      setPreflight({ id: experimentId, value: cachedPreflight(api, experimentId, contentLocale), pending: placementsPending(api, experimentId, contentLocale), blocking: placementsBlocking(api, experimentId, contentLocale) })
      const shared = placements === undefined ? undefined : isSharedTest(placements, currentPuckDocument(window.location.pathname, admin, placements))
      setLoaded(value => ({ ...(value?.id === experimentId ? value : {}), id: experimentId, shared: shared ?? (value?.id === experimentId ? value.shared : undefined) }))
    }, false, contentLocale)
    const focus = () => { void focusPlacements(api, experimentId, contentLocale) }
    window.addEventListener('focus', focus)
    return () => { release(); window.removeEventListener('focus', focus) }
  }, [api, admin, experimentId, status, access.surface?.canManage, contentLocale])

  const outerLabel = usePuckSelector(state => {
    const outer = nearestOuterTest(localNestedTests(state.appState.data), props.id)
    return outer ? nestedTestLabel(outer) : false
  })
  const outerId = usePuckSelector(state => {
    const outer = nearestOuterTest(localNestedTests(state.appState.data), props.id)
    const ref = outer?.props.experiment as ExperimentRef | undefined
    return ref?.id === undefined ? '' : String(ref.id)
  })
  const outerTest = useArms(outerId === '' ? undefined : outerId)
  const blockVisibility = usePuckSelector(state => {
    const visibility = localBlockVisibility(state.appState.data, props.id)
    return visibility?.hidden ? 'hidden' : visibility?.hideOn.join(' and ') ?? ''
  })
  const hidden = blockVisibility === 'hidden'
  const visibilityNotice = hidden ? editorCopy.hidden : blockVisibility ? editorCopy.hiddenOn(blockVisibility) : undefined
  const localPlacement = usePuckSelector(state => {
    const count = experimentId === undefined ? 0 : localPlacements(state.appState.data).get(String(experimentId))?.size ?? 0
    return count > 1 ? 'multiple' : count === 1 ? 'single' : 'none'
  })
  const locallyShared = localPlacement === 'multiple'

  const result = experimentId === undefined || loaded?.id !== experimentId ? undefined : loaded
  const shared = locallyShared || result?.shared === true
  const experiment = cachedExperiment ?? result?.doc
  const nestedNotice = outerLabel !== false ? hidden ? editorCopy.nestedHidden(outerTest?.doc?.name ?? outerLabel)
    : editorCopy.nested(outerTest?.doc?.name ?? outerLabel, experiment?.name ?? props.experiment?.slug) : undefined
  const noAccess = access.error === 'forbidden' || !!access.surface && !access.surface.canManage && !access.surface.canReadResults
  const resultsOnly = access.surface?.canReadResults === true && !access.surface.canManage
  const unavailable = result?.forbidden || result?.missing
  const canManage = access.surface?.canManage === true && !unavailable
  const canSetUp = access.surface?.canManage === true && (experimentId === undefined || result?.missing === true)
  const setupStatus = experiment?.status === 'draft' || experiment?.status === 'stopped'
  const previousStatus = useRef<{ id: typeof experimentId; status: typeof status }>(undefined)
  useEffect(() => {
    const previous = previousStatus.current
    previousStatus.current = { id: experimentId, status }
    if (experimentId === undefined || !status || previous?.id !== experimentId || !previous.status || previous.status === status || !canManage) return
    const checkedStatus = cachedPreflight(api, experimentId, contentLocale)?.checks?.find(check => check.code === 'invalid-status')
    if (checkedStatus && checkedStatus.ok !== setupStatus) invalidatePlacements(api, experimentId, contentLocale)
  }, [api, experimentId, status, setupStatus, canManage, contentLocale])
  const settledPreflight = preflight?.id === experimentId ? preflight?.value : undefined
  const readinessRead = experimentId === undefined || preflight?.pending ? undefined : cachedReadinessRead(api, experimentId, contentLocale)
  const checkedVersion = settledPreflight?.document
  const version = checkedVersion?.updatedAt && experiment?.updatedAt && checkedVersion.updatedAt < experiment.updatedAt ? undefined : checkedVersion
  const legacyStatusChanged = !checkedVersion && setupStatus && settledPreflight?.checks.some(check => check.code === 'invalid-status' && !check.ok)
  const statusChanged = !!experiment && (statusOrRoundChanged(version, experiment) || legacyStatusChanged)
  const documentReadRetry = result?.read?.retry
  const needsRead = !preflight?.pending && !documentReadRetry && canManage && !!experiment && (documentChanged(version, experiment) || legacyStatusChanged
    || !!readinessRead && [401, 403, 404].includes(readinessRead.status))
  useEffect(() => {
    if (needsRead && document.visibilityState === 'visible') readTest()
  }, [needsRead, settledPreflight, readinessRead, readTest])
  const editable = canManage && !!experiment && !lockedReason(experiment.status, 'arms', EDITABLE_BY_STATUS) && !statusChanged
  useEffect(() => {
    if (!editable || copyConfirmation && copyConfirmation.key !== bindingKey) setCopyConfirmation(null)
  }, [bindingKey, copyConfirmation, editable])
  const [removed, setRemoved] = useState<{ key: string; revision: number; contentRemoved: boolean } | null>(null)
  useEffect(() => {
    // Dialog cleanup must close the native modal before an outside tab can receive focus.
    if (removed?.key === bindingKey) root.current?.querySelector<HTMLButtonElement>('[role="tab"]')?.focus()
  }, [removed, bindingKey])
  const splitIntent = useRef(false)
  const [weightEdits, setWeightEdits] = useState<WeightEdits>({})
  const [nameEdits, setNameEdits] = useState<Partial<Record<ArmKey, NameEdit>>>({})
  const [draftBinding, setDraftBinding] = useState(bindingKey)
  if (draftBinding !== bindingKey) {
    setDraftBinding(bindingKey)
    setWeightEdits({})
    setNameEdits({})
    splitIntent.current = false
  }
  const setNameEdit = (key: ArmKey, edit: NameEdit | null) => setNameEdits(current => {
    const next = { ...current }
    if (edit) next[key] = edit
    else delete next[key]
    return next
  })
  useEffect(() => {
    setRemoving(current => current?.key === bindingKey ? current : null)
  }, [bindingKey])
  const writes = useArmWrites({ url: `${api}/xp-experiments/${encodeURIComponent(String(experimentId))}`, bindingKey, status,
    controlKeys: [
      'split', ...(experiment && experiment.arms.filter(arm => arm.kind === 'variant').length < 3 ? ['add'] : []), ...(experiment?.arms.map(arm => `remove:${arm.key}`) ?? []),
      ...(removing?.key === bindingKey ? [`remove:${removing.arm.key}`] : []),
      ...orphanSlots.map(slot => `leftover:${slot}`),
    ],
    publish: doc => {
      const accepted = publishExperiment(experimentId!, doc)
      if (isCurrentBinding()) setLoaded(value => ({ id: experimentId, doc: accepted, shared: value?.id === experimentId ? value?.shared : undefined }))
      return accepted
    }, isCurrent: isCurrentBinding, onWrite: () => setClearError(null), onSaved: () => { invalidatePlacements(api, experimentId!, contentLocale) } })
  // The slot arrays belong to the page; reading the test is unnecessary to edit them.
  const pageSlots = usePuckSelector(state => (['control', 'variantA', 'variantB', 'variantC'] as const).filter(slot => {
    const content: unknown = state.getItemById(props.id)?.props[slot]
    return slot === 'control' || Array.isArray(content) && content.length > 0
  }).join(','))
  // Keep a page-observed version reachable while its last child is replaced.
  const observedSlots = useRef({ key: bindingKey, slots: new Set<string>() })
  if (observedSlots.current.key !== bindingKey) observedSlots.current = { key: bindingKey, slots: new Set() }
  for (const slot of pageSlots.split(',')) observedSlots.current.slots.add(slot)
  const tabs = unavailable || !experiment ? [...observedSlots.current.slots].sort((a, b) => a.localeCompare(b)).map(slot => ({ slot: slot as ArmSlot, label: slotLabels[slot as ArmSlot] })) : [...tabsFor(experiment), ...orphanSlots.map(slot => ({ slot, label: editorCopy.outsideTest(slotLabels[slot]) }))]
  const activeSlot = active && active.id === experimentId ? active.slot : undefined
  const slot = tabs.find(tab => tab.slot === activeSlot)?.slot ?? tabs[0]?.slot ?? 'control'
  const slotEmpty = usePuckSelector(state => {
    const content: unknown = state.getItemById(props.id)?.props[slot]
    return !Array.isArray(content) || content.length === 0
  })
  useEffect(() => {
    publishOutlineVersion(getPuck, props.id, slot)
    return () => publishOutlineVersion(getPuck, props.id)
  }, [getPuck, props.id, slot])
  const Slot = props[slot]
  const originalLabel = tabs.find(tab => tab.slot === 'control')?.label ?? slotLabels.control
  const winnerKey = experiment?.decision?.winnerArm
  const winner = tabs.find(tab => tab.slot === winnerKey)?.label

  function selectBlock() {
    const { dispatch, getSelectorForId } = getPuck()
    const itemSelector = getSelectorForId(props.id)
    if (itemSelector) dispatch({ type: 'setUi', ui: { itemSelector } })
  }

  function requestCopy(variant: ArmSlot) {
    if (!editable || !isCurrentBinding()) return
    const item = getPuck().getItemById(props.id)
    const target = item?.props[variant]
    if (Array.isArray(target) && target.length) setCopyConfirmation({ key: bindingKey, slot: variant })
    else copyTo(variant)
  }

  function copyTo(variant: ArmSlot) {
    setCopyConfirmation(null)
    if (!editable || !isCurrentBinding()) return
    const { getItemById, dispatch, getSelectorForId } = getPuck()
    const item = getItemById(props.id)
    if (!item || !Array.isArray(item.props.control) || !item.props.control.length) return
    const selector = getSelectorForId(props.id)
    if (!selector) return
    dispatch({ type: 'replace', destinationIndex: selector.index, destinationZone: selector.zone,
      data: { ...item, props: { ...item.props, [variant]: cloneSlot(item.props.control) } },
    })
  }

  function removeContent(slot: ArmSlot) {
    if (!isCurrentBinding()) return
    const { getItemById, dispatch, getSelectorForId } = getPuck()
    const item = getItemById(props.id), selector = getSelectorForId(props.id)
    if (!item || !selector) { setClearError({ key: bindingKey, message: editorCopy.removeUncleared }); return }
    setClearError(null)
    if (countSlotBlocks(item.props[slot]) === 0) {
      setRemoved(current => ({ key: bindingKey, revision: (current?.revision ?? 0) + 1, contentRemoved: false }))
      setActive({ id: experimentId, slot: 'control' })
      return
    }
    dispatch({ type: 'replace', destinationIndex: selector.index, destinationZone: selector.zone,
      data: { ...item, props: { ...item.props, [slot]: [] } },
    })
    setRemoved(current => ({ key: bindingKey, revision: (current?.revision ?? 0) + 1, contentRemoved: true }))
    setActive({ id: experimentId, slot: 'control' })
  }

  function bind(experiment: ExperimentRef) {
    if (!isCurrentBinding()) return false
    const { getItemById, dispatch, getSelectorForId } = getPuck()
    const item = getItemById(props.id), selector = getSelectorForId(props.id)
    if (!item || !selector || String(item.props.experiment?.id) !== String(experimentId)) return false
    if (experimentId !== undefined) invalidatePlacements(api, experimentId, contentLocale)
    if (experiment) invalidatePlacements(api, experiment.id, contentLocale)
    dispatch({ type: 'replace', destinationIndex: selector.index, destinationZone: selector.zone,
      data: { ...item, props: { ...item.props, experiment } },
    })
    return true
  }

  async function newTestArms(): Promise<Arm[]> {
    if (!isCurrentBinding()) throw new Error('binding')
    const item = getPuck().getItemById(props.id)
    if (!item) throw new Error('binding')
    if (experimentId === undefined || result?.missing || result?.forbidden || result?.error) return armsFromBlock({ arms: [defaultArms('block')[0]!] }, item.props)
    // Another placement can rename or add a version while this dialog is open.
    const response = await fetch(`${api}/xp-experiments/${encodeURIComponent(String(experimentId))}?depth=0`, { credentials: 'include', cache: 'no-store' })
    if (response.status === 403 || response.status === 404) return armsFromBlock({ arms: [defaultArms('block')[0]!] }, item.props)
    if (!response.ok) throw new Error('load')
    const doc: unknown = await response.json()
    const latest = getPuck().getItemById(props.id)
    if (!isCurrentBinding() || !isExperiment(doc) || !latest) throw new Error('binding')
    return armsFromBlock(doc, latest.props)
  }

  function createFromBlock() {
    if (!root.current) return
    creation.current = openCreateExperimentDrawer(root.current, { admin, api }, {
      initialName: pageTitle,
      arms: newTestArms,
      onCreate: bind,
    })
  }
  async function setUpTest() {
    if (setupBusy.current || !canSetUp || !root.current) return
    const source = root.current
    setupBusy.current = true; setSettingUp(true); setSetupError('')
    try {
      const created = await createBlockTest(api, pageTitle, await newTestArms())
      if (bind(created)) {
        const content = readVersionContent(versionContentKey(getPuck(), created.id, props.id))
        configuration.current?.drawer.close()
        const drawer = openConfigureTestDrawer(source, { admin, api, contentLocale }, created.id, content, () => { configuration.current = undefined })
        configuration.current = { id: created.id, drawer }
      } else creation.current = openCreateExperimentDrawer(source, { admin, api }, { created, onCreate: () => false })
    } catch (cause) {
      if (isCurrentBinding()) setSetupError(cause instanceof CreateRefused ? cause.message : editorCopy.createError)
    } finally { setupBusy.current = false; if (isCurrentBinding()) setSettingUp(false) }
  }
  const savedPlacements = placements?.id === experimentId ? placements?.value : undefined
  const editorPage = currentPuckDocument(window.location.pathname, admin, savedPlacements)
  const placementMessage = hidden || statusChanged ? undefined : editorPlacementMessage(savedPlacements, editorPage, experiment?.status)
  const contentKey = usePuckSelector(state => experimentId === undefined || !canManage || (!sidebar && configuration.current?.id !== experimentId)
    ? '' : versionContentKey(state, experimentId, props.id))
  const versionContent = useMemo(() => readVersionContent(contentKey), [contentKey])
  useEffect(() => {
    const opened = configuration.current
    if (opened && opened.id === experimentId) opened.drawer.updateVersionContent(versionContent)
  }, [experimentId, versionContent])
  const currentPreflight = preflight && preflight.id === experimentId && Array.isArray(preflight.value?.checks) ? preflight.value : null
  const livePage = editorPage && editable && sidebar && localPlacement !== 'none' ? { ...editorPage, versionContent } : editorPage
  const surface = access.surface ? { ...access.surface, editorPage: livePage, apiRoute: api, adminRoute: admin, editorPlacementMessage: placementMessage, contentLocale } : undefined
  const sidebarDrafts: ActionTestApi['fieldDrafts'] = {
    ...Object.fromEntries(Object.entries(weightEdits).map(([key, draft]) => [`weight:${key}`, draft])),
    ...Object.fromEntries(Object.entries(nameEdits).map(([key, draft]) => [`name:${key}`, {
      label: editorCopy.versionName(experiment?.arms.find(arm => arm.key === key)?.label ?? draft.base), base: draft.base, value: draft.draft,
    }])),
  }
  const hasSidebarDraft = Object.keys(sidebarDrafts).length > 0
  const showVersions = experiment && access.surface && !noAccess
  const quickTest: ActionTestApi = {
    doc: experiment ? { ...experiment, id: experimentId!, kind: 'block' } as TestDocument : null,
    preflight: currentPreflight, preflightRead: experimentId === undefined ? undefined : cachedReadinessRead(api, experimentId, contentLocale), preflightError: !currentPreflight ? placementReadError(api, experimentId!, contentLocale) ?? null : null, preflightPending: documentPending || !preflight || preflight.id !== experimentId || preflight.pending,
    hasUnsaved: writes.busy || hasSidebarDraft, fieldDrafts: sidebarDrafts, saving: writes.busy ? 'saving' : 'idle', stale: false, errors: {},
    loadState: 'ready', statusReadPending: statusChanged,
    refreshPreflight: async supersede => { if (experimentId !== undefined) { if (supersede) invalidatePlacements(api, experimentId, contentLocale); await refreshPlacements(api, experimentId, contentLocale) } },
    reload: async () => {
      if (experimentId === undefined || !isCurrentBinding()) return
      invalidatePlacements(api, experimentId, contentLocale)
      await Promise.all([loadTest.current?.(), refreshPlacements(api, experimentId, contentLocale)])
    },
    acceptTransition: result => {
      if (experimentId === undefined) return
      notifyTestDocument(api, experimentId)
      const doc = (result as { doc?: EditorExperiment } | undefined)?.doc
      if (doc) publishExperiment(experimentId, doc)
    },
  }
  const placementNotice = quickTest.preflightRead?.message ?? placementMessage
  const contentNotice = sidebar && editable && surface && quickTest.doc
    ? editorContentNotice(currentPreflight, pageReadinessContext(quickTest.doc, currentPreflight, surface)) : undefined
  usePlacementNotice(api, experimentId, canManage ? placementNotice ?? contentNotice : undefined, contentLocale)
  usePageSaveReadiness(api, sidebar && canManage ? experimentId : undefined, editorPage, contentLocale)
  const now = useScheduleClock(experiment ? [experiment] : [], surface?.timeZone)
  const schedule = experiment && !statusChanged
    ? scheduleStatus(experiment, now, currentPreflight?.timing, surface?.timeZone, currentPreflight?.pauseAttribution) : undefined
  // The sidebar mounts only while this block is selected, so canvas chrome never depends on it:
  // selecting the block must not move the content under the pointer.
  const runningInSidebar = !!(sidebar && showVersions && (schedule?.status === 'running' || schedule?.status === 'scheduled'))
  const runningPlacement = runningInSidebar && canManage && !quickTest.preflightRead?.message ? placementMessage : undefined
  const placementNoticeView = (inSidebar: boolean) => <>
    {nestedNotice ? <Banner tone="info">{nestedNotice}</Banner> : null}{visibilityNotice ? <Banner tone="info">{visibilityNotice}</Banner> : null}
    {canManage ? <PlacementNotice read={quickTest.preflightRead} message={inSidebar && runningPlacement ? undefined : placementMessage}
      running={experiment?.status === 'running'} onRetry={() => { if (experimentId !== undefined) void refreshPlacements(api, experimentId, contentLocale) }} /> : null}
  </>
  const sidebarTest = currentPreflight && editorPage && nestedNotice && !hidden ? { ...quickTest, preflight: { ...currentPreflight,
    checks: editorNestedChecks(currentPreflight.checks, editorPage, { outerSlug: outerLabel || '', innerSlug: props.experiment?.slug ?? '' }),
  } } : quickTest
  const sidebarBlockers = surface ? sidebarReadinessBlockers(sidebarTest, surface) : []
  const sidebarHasPrimary = !!(canManage && experiment && surface && quickTestActions(quickTest, surface, now).visible.some(action => action.tone === 'primary'))

  const leftoverControls = experiment && orphanSlots.length ? <LeftoverVersions slots={orphanSlots} active={slot} dragging={dragging} experiment={experiment} writes={writes} canManage={canManage}
    countBlocks={slot => countSlotBlocks(getPuck().getItemById(props.id)?.props[slot])} onDelete={removeContent} onSelect={slot => { if (isCurrentBinding()) setActive({ id: experimentId, slot }) }} /> : null

  const documentRead = !experiment && result?.read ? classifyReadinessRead(result.read.status, undefined, documentFailures.current.failures, { kind: 'document', surface: 'editor', resultsOnly }) : undefined
  const accessNotice = (inSidebar: boolean) => result?.missing ? <p className="xp-ui-help">{editorCopy.deleted}</p> : documentRead ? documentRead.retry ? <Banner tone="error" action={<Button onClick={readTest}>{editorCopy.retrySetup}</Button>}>{documentRead.message}</Banner> : <p className="xp-ui-help">{documentRead.message}</p>
        : !access.surface && !access.error ? <p className="xp-ui-help" role="status">{editorCopy.loading}</p> : access.error === 'unavailable' ? <p className="xp-ui-help">{editorCopy.controlsUnavailable} <Button onClick={access.retry}>{editorCopy.retrySetup}</Button></p>
        : experimentId === undefined && resultsOnly ? <p className="xp-ui-help">{editorCopy.setupForbidden}</p>
        : experimentId === undefined && noAccess ? <p className="xp-ui-help">{pickerCopy.forbiddenUnbound}</p>
        : experimentId !== undefined && (noAccess || unavailable || resultsOnly) ? <p className="xp-ui-help">{resultsOnly ? pickerCopy.resultsOnly : pickerCopy.forbidden}</p> : inSidebar && runningInSidebar ? null : <Banner tone={experiment?.status === 'running' ? 'warning' : 'info'}>
        {experimentId === undefined ? bannerFor() : experiment ? statusChanged ? READINESS_COPY.checking : schedule?.status === 'scheduled'
          ? schedule.line : bannerFor(experiment.status, winner, originalLabel, experiment.decision ?? null) : editorCopy.loading}
        {!statusChanged && experiment?.status === 'archived' ? <>
          <p>{editorCopy.archivedStepsWhy}</p>
          <ol>{editorCopy.archivedSteps.map(step => <li key={step}>{step}</li>)}</ol>
        </> : null}
      </Banner>

  const versionLockMessage = editable || !experiment ? undefined : canManage
    ? editorCopy.locked[(schedule?.status ?? experiment.status) as keyof typeof editorCopy.locked] ?? editorCopy.lockedGeneric
    : editorCopy.readOnlyVersions

  const removeDialog = removing?.key === bindingKey ? <RemoveVersion name={experiment?.name} count={countSlotBlocks(getPuck().getItemById(props.id)?.props[removing.arm.key])} shared={locallyShared ? true : result?.shared} arm={removing.arm} writes={writes} onRemove={removeContent} onClose={() => setRemoving(null)} /> : null
  const replacingLabel = confirming ? tabs.find(tab => tab.slot === confirming)?.label ?? confirming : undefined
  const more = access.surface?.canManage && experimentId !== undefined ? <SidebarMore>
    <Button disabled={hasSidebarDraft} onClick={() => setChoosing(true)}>{editorCopy.differentTest}</Button>
  </SidebarMore> : null

  return <section ref={root} className="xp-slot-root xp-slot-editor" style={props.accent ? accentVariables(props.accent[mode]) as CSSProperties : undefined}>
    {sidebar ? <>
      {createPortal(<div onClick={event => event.stopPropagation()} onKeyDown={event => event.stopPropagation()}>
        <section aria-label={editorCopy.testGroup} tabIndex={-1} data-dialog-focus-scope><FieldGroup label={editorCopy.testGroup} collapsible={false}>
          {experiment ? <div className="xp-slot-test-heading"><strong>{experiment.name}</strong>{!statusChanged ? <StatusChip status={schedule?.status ?? experiment.status} /> : null}</div> : null}
          {schedule?.line ? <p className="xp-ui-help" role="status">{schedule.line}</p> : null}
          {accessNotice(true)}
          {shared ? <Banner tone="info">{editorCopy.sharedTest}</Banner> : null}
          {placementNoticeView(true)}{editable ? <BlockerList steps={sidebarBlockers} /> : null}
          {experimentId !== undefined && access.surface && !result?.missing && !result?.error && !noAccess && (!unavailable || resultsOnly) ? <ConfigureTestControl secondary={sidebarHasPrimary} id={experimentId} routes={{ admin, api, contentLocale }} versionContent={versionContent} /> : null}
          {canManage && experiment && surface ? <QuickTestActions key={experimentId} test={quickTest} surface={surface} /> : null}
          {canSetUp ? <Button variant="primary" busy={settingUp} disabled={settingUp} onClick={() => void setUpTest()}>{editorCopy.createLabel}</Button> : null}
          {experimentId === undefined && canManage ? <Button disabled={settingUp} onClick={() => setChoosing(true)}>{editorCopy.existingTest}</Button> : null}
          {setupError && canSetUp ? <p role="alert">{setupError}</p> : null}
        </FieldGroup></section>
      </div>, sidebar.test)}
      {createPortal(<div onClick={event => event.stopPropagation()} onKeyDown={event => event.stopPropagation()}>
        {Object.entries(sidebarDrafts).map(([id, draft]) => {
          const [kind, key] = id.split(':') as [string, ArmKey]
          if (showVersions && experiment.arms.some(arm => arm.key === key)) return null
          return <Banner key={id} tone="warning" action={<Button onClick={() => {
            if (kind === 'name') setNameEdit(key, null)
            else setWeightEdits(current => { const next = { ...current }; delete next[key]; return next })
          }}>{TEST_PAGE.discardEdit}</Button>}>
            {TEST_PAGE.detachedEdit(draft.label)} <strong>{draft.value || TEST_PAGE.emptyValue}</strong>
          </Banner>
        })}
        {showVersions ? <section aria-label={editorCopy.versionsGroup} tabIndex={-1} data-dialog-focus-scope><FieldGroup label={editorCopy.versionsGroup} collapsible={false}>
          <VersionLock key={bindingKey} message={versionLockMessage} detail={runningPlacement}>{lockId => <>
          <VersionWeights key={bindingKey} edits={weightEdits} setEdits={setWeightEdits} groupId={props.id} splitIntent={splitIntent} experiment={experiment} writes={writes} editable={editable} showSplit={editable}
            beforeActions={leftoverControls}
            beforeSplit={editable ? <AddVariant experiment={experiment} writes={writes} onSelect={slot => { if (isCurrentBinding()) setActive({ id: experimentId, slot }) }} /> : null}
            renderRow={(arm, input) => <VersionCard label={arm.label} active={arm.kind !== 'holdout' && slot === arm.key} dragging={dragging} interactive={arm.kind !== 'holdout'}
              onSelect={() => setActive({ id: experimentId, slot: arm.kind === 'holdout' ? 'control' : arm.key as ArmSlot })}>
                <VersionName key={`${experimentId}-${arm.key}`} arm={arm} writes={writes} editable={editable} draftState={[nameEdits[arm.key] ?? null, edit => { if (isCurrentBinding()) setNameEdit(arm.key, edit) }]} />
                {input}
              {editable && (arm.kind === 'variant' || arm.kind === 'holdout') ? <div className="xp-slot-version-actions">
                {arm.kind === 'variant' ? <Button size="sm" disabled={originalEmpty} aria-disabled={writes.busy || undefined} onClick={event => { if (!writes.busy) { event.currentTarget.focus(); requestCopy(arm.key as ArmSlot) } }}>{editorCopy.copy(originalLabel)}</Button> : null}
                {editable ? <Button size="sm" aria-describedby={lockId} aria-disabled={writes.busy || undefined} onClick={event => { if (!writes.busy) { event.currentTarget.focus(); setRemoving({ key: bindingKey, arm }) } }}>{editorCopy.removeVersion}</Button> : null}
              </div> : null}
              {arm.kind === 'holdout' ? <p className="xp-ui-help xp-slot-version-help">{editorCopy.holdoutContent(originalLabel)}</p> : null}
              {editable && arm.kind === 'variant' && originalEmpty ? <p className="xp-ui-help xp-slot-version-help">{editorCopy.copyEmpty(originalLabel)}</p> : null}
            </VersionCard>} />
          </>}</VersionLock>
        </FieldGroup></section> : null}
        {writes.busy ? <p role="status">{editorCopy.savingVersions}</p> : null}
        {writes.error ? <p role="alert">{writes.error}</p> : null}
        {clearError?.key === bindingKey ? <div role="alert"><p>{clearError.message}</p><ol>{editorCopy.removeUnclearedSteps.map(step => <li key={step}>{step}</li>)}</ol></div> : null}
        {removed?.key === bindingKey && removed.contentRemoved ? <p>{editorCopy.removed}</p> : null}
        {experiment && experiment.status !== 'draft' ? <ResultsReadout key={`results-${experimentId}`} id={experimentId!} api={api} experiment={experiment} more={more}
          onRefresh={canManage && experiment.status === 'stopped' ? () => { void quickTest.refreshPreflight(true) } : undefined} /> : more}
        {editable && confirming && replacingLabel ? <ConfirmDialog title={editorCopy.replaceTitle(replacingLabel, experiment?.name)}
          description={editorCopy.replaceConfirm(replacingLabel, originalLabel)}
          onClose={() => setCopyConfirmation(null)} cancelLabel={editorCopy.cancel}
          confirm={{ label: editorCopy.replace, destructive: true, onClick: () => copyTo(confirming) }} /> : null}
        {removeDialog}
        {choosing ? <Dialog open title={experimentId === undefined ? editorCopy.existingTest : editorCopy.differentTest} onClose={() => setChoosing(false)}><div className="xp-slot-drawer">
          <ExperimentPicker value={props.experiment ?? null} allowEmpty={false} onChange={value => { if (value && bind(value)) setChoosing(false) }} />
          <Button disabled={experimentId !== undefined && !experiment && !unavailable && !result?.error} onClick={() => { setChoosing(false); createFromBlock() }}>{editorCopy.createAnother}</Button>
          <Button onClick={() => setChoosing(false)}>{editorCopy.cancel}</Button>
        </div></Dialog> : null}
      </div>, sidebar.controls)}
    </> : null}
    <EditorControls className="xp-slot-chrome" selected={isSelected} onSelect={selectBlock}>
      <header className="xp-slot-header" tabIndex={0} aria-label={editorCopy.selectBlock}
        onKeyDown={event => {
          if (event.target === event.currentTarget && (event.key === 'Enter' || event.key === ' ')) {
            event.preventDefault()
            selectBlock()
          }
        }}>
        <h3 className={experimentId === undefined || result?.missing ? "xp-slot-title xp-slot-title-sentence" : "xp-slot-title"} title={experimentId === undefined ? editorCopy.unbound : result?.missing ? editorCopy.deleted : experiment?.name ?? experimentSlotLabel}>{experimentId === undefined ? editorCopy.unbound : result?.missing ? editorCopy.deleted : experiment?.name ?? experimentSlotLabel}</h3>
        {experiment && !statusChanged ? <StatusChip status={schedule?.status ?? experiment.status} /> : null}
      </header>
      {canSetUp || result?.missing ? null : accessNotice(false)}
      {shared ? <Banner tone="info">{editorCopy.sharedTest}</Banner> : null}
      {placementNoticeView(false)}
      {setupError && canSetUp ? <p role={sidebar ? undefined : 'alert'}>{setupError}</p> : null}
      {canSetUp ? <Button variant="primary" busy={settingUp} disabled={settingUp} onClick={() => void setUpTest()}>{editorCopy.createLabel}</Button> : null}
    </EditorControls>
    <Tabs disabled={dragging} label={editorCopy.tabs} value={slot} renderHeader={children => <EditorControls className="xp-ui-tabs-header">{children}</EditorControls>} onChange={value => setActive({ id: experimentId, slot: value as ArmSlot })}
      items={tabs.map(tab => ({ id: tab.slot, label: tab.label, content: tab.slot === slot ?
        <div className={slotEmpty ? 'xp-slot-panel xp-slot-panel-empty' : 'xp-slot-panel'}>
          <Slot className="xp-slot-drop-target" />
          {slotEmpty ? <span className="xp-slot-drop-label">{editorCopy.dropZone(tabs.find(tab => tab.slot === slot)?.label ?? slotLabels[slot])}</span> : null}
        </div> : null }))} />
  </section>
}

export function createExperimentSlotEditor({ routes: inputRoutes, accent }: { routes?: PuckRoutes; accent?: string } = {}): ComponentConfig<ExperimentSlotProps> {
  validateAccent(accent)
  const sets = accent ? deriveAccent(accent) : undefined
  const routes = resolvePuckRoutes(inputRoutes)
  return {
    label: experimentSlotLabel,
    fields: { ...experimentSlotFields, experiment: { type: 'custom', label: pickerCopy.label,
      render: () => <PuckHostProvider routes={routes}><TestSidebarField /></PuckHostProvider>,
    } },
    defaultProps: experimentSlotDefaultProps,
    ...experimentClipboard,
    render: props => <PuckHostProvider routes={routes}><EditorRender {...props} accent={sets} /></PuckHostProvider>,
  }
}

export const ExperimentSlotEditor = createExperimentSlotEditor()
