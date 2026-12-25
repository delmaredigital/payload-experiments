'use client'

import { surfaceUrls } from '../../../testSurface/surfaceUrls.js'
import { fetchAllDocs } from '../../../lib/fetchAllDocs.js'

import { useEffect, useId, useRef, useState } from 'react'
import { useRouter } from 'next/navigation.js'
import { formatAdminURL } from 'payload/shared'
import type { DocId, UnitType } from '../../../types/contracts.js'
import type { BlockPageCollection } from '../../../types/surface.js'
import type { SurfaceProps } from '../../../testSurface/surface/contracts.js'
import { useXpStepNav } from '../useXpStepNav.js'
import { SURFACE_COPY } from '../../../testSurface/copy/surface.js'
import { PAGE_COPY } from '../../../testSurface/copy/pages.js'
import { NEW_TEST_COPY as C } from '../../copy/newTest.js'
import { CreateRefused, createTest } from '../../../puck/editor/createTest.js'
import { PageWizard } from './PageWizard.js'
import { Button } from '../../../ui/Button.js'
import { TextInput, Textarea } from '../../../ui/Inputs.js'
import { PageCombobox } from '../../../testSurface/surface/pagePicker/PageCombobox.js'
import { Select } from '../../../ui/Select.js'
import './newTest.css'

type Layer = { id: DocId; name: string }

export function NewTest({ surface, blockPageCollections = [] }: { surface: SurfaceProps; blockPageCollections?: BlockPageCollection[] }) {
  useXpStepNav([{ label: SURFACE_COPY.title, url: surfaceUrls.home(surface.adminRoute) }, { label: SURFACE_COPY.newTest }])
  const router = useRouter()
  const id = useId()
  const [blockCollection, setBlockCollection] = useState('')
  const collection = blockPageCollections.find(entry => entry.slug === blockCollection) ?? blockPageCollections[0]
  const supportsPuck = collection?.editors.includes('puck')
  const supportsBlocks = collection?.editors.includes('blocks')
  const supportsBothEditors = supportsPuck && supportsBlocks
  const puckLabelId = `${id}-puck-editor`
  const blocksLabelId = `${id}-blocks-editor`
  const kinds = [collection, surface.pageCollections?.length, surface.flagPoints.length].filter(Boolean).length
  const [selectedStep, setStep] = useState<'kind' | 'block' | 'setting' | 'name'>('kind')
  const step = selectedStep === 'kind' && kinds === 1
    ? collection ? 'block' : surface.flagPoints.length ? 'setting' : 'name'
    : selectedStep
  const [kind, setKind] = useState<'flag' | 'page'>(surface.flagPoints.length ? 'flag' : 'page')
  const [created, setCreated] = useState<DocId>()
  const [pointId, setPointId] = useState('')
  const point = surface.flagPoints.find(item => item.id === pointId)
  const [unitType, setUnitType] = useState<UnitType>('visitor')
  const [name, setName] = useState('')
  const [hypothesis, setHypothesis] = useState('')
  const [advanced, setAdvanced] = useState(false)
  const [layers, setLayers] = useState<Layer[]>([])
  const [layer, setLayer] = useState<DocId>()
  const [layerState, setLayerState] = useState<'loading' | 'ready' | 'error'>('loading')
  const [layerRetry, setLayerRetry] = useState(0)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const inFlight = useRef(false)

  useEffect(() => {
    if (step !== 'setting' || !advanced) return
    const controller = new AbortController()
    setLayerState('loading')
    void (async () => {
      try {
        const response = await fetchAllDocs<Layer>(`${surface.apiRoute.replace(/\/$/, '')}/xp-layers?depth=0`, { credentials: 'include', signal: controller.signal })
        if (!response.ok) throw new Error('groups')
        if (!controller.signal.aborted) { setLayers(response.docs); setLayerState('ready') }
      } catch { if (!controller.signal.aborted) setLayerState('error') }
    })()
    return () => controller.abort()
  }, [step, advanced, surface.apiRoute, layerRetry])

  async function submit() {
    if (inFlight.current || (kind === 'flag' && !point) || !name.trim()) return
    inFlight.current = true
    setPending(true)
    setError('')
    try {
      const { id } = await createTest(surface.apiRoute, { kind, unitType: kind === 'page' ? 'visitor' : unitType, name, ...(kind === 'flag' ? { flagPoint: point!.id } : surface.pageCollections?.length === 1 ? { pageCollection: surface.pageCollections[0]!.slug } : {}),
        ...(kind !== 'flag' || layer === undefined ? {} : { layer }), ...(hypothesis.trim() ? { hypothesis } : {}) })
      if (kind === 'page') { setCreated(id); inFlight.current = false; setPending(false); return }
      router.push(formatAdminURL({ adminRoute: surface.adminRoute, path: `/experiments/${encodeURIComponent(String(id))}` }))
    } catch (cause) {
      setError(cause instanceof CreateRefused ? cause.message : C.createError)
      inFlight.current = false
      setPending(false)
    }
  }

  const changeKind = () => { setError(''); setStep('kind') }
  if (created !== undefined && step === 'name' && kind === 'page') return <PageWizard id={created} surface={surface} />
  return <div className="xp-new-test">
    {step === 'kind' ? <>
      {kinds > 1 ? <h2>{C.question}</h2> : null}
      <div className="xp-new-test-cards">
        {collection ? <button type="button" className="xp-ui-card xp-new-test-card" onClick={() => setStep('block')}>
          <strong>{C.block}</strong><span>{surface.admin?.descriptions?.block?.trim() || C.blockMeaning}</span>
        </button> : null}
        {surface.pageCollections?.length ? <button type="button" className="xp-ui-card xp-new-test-card" onClick={() => { setKind('page'); setStep('name') }}>
          <strong>{C.page}</strong><span>{surface.admin?.descriptions?.page?.trim() || C.pageMeaning}</span>
        </button> : null}
        {surface.flagPoints.length > 0 ? <button type="button" className="xp-ui-card xp-new-test-card" onClick={() => { setKind('flag'); setStep('setting') }}>
          <strong>{C.setting}</strong><span>{surface.admin?.descriptions?.setting?.trim() || C.settingMeaning}</span>
        </button> : null}
      </div>
      {!collection && !surface.flagPoints.length && !surface.pageCollections?.length ? <p>{C.unavailable}</p> : null}
    </> : step === 'block' ? <>
      {/* With one kind the choice step is skipped, so its name would be a leftover heading. */}
      {kinds > 1 ? <h2>{C.block}</h2> : null}
      {collection ? <>
        {blockPageCollections.length > 1 ? <div className="xp-new-test-collection">
          <Select id={`${id}-page-type`} label={C.pageType} value={collection.slug} onChange={event => setBlockCollection(event.currentTarget.value)}>
            {blockPageCollections.map(entry => <option key={entry.slug} value={entry.slug}>{entry.label}</option>)}
          </Select>
        </div> : null}
        <div className="xp-new-test-help">
          {supportsBothEditors ? <p>{C.mixedEditorHandoff}</p> : null}
          {supportsPuck ? <>
            {supportsBothEditors ? <p id={puckLabelId}>{C.pagesMarked(PAGE_COPY.puckEditor)}</p> : <p>{C.handoff}</p>}
            <ol aria-labelledby={supportsBothEditors ? puckLabelId : undefined}>{C.handoffSteps.map(step => <li key={step}>{step}</li>)}</ol>
          </> : null}
          {supportsBothEditors ? <>
            <p id={blocksLabelId}>{C.pagesMarked(PAGE_COPY.blocksEditor)}</p>
            <p role="group" aria-labelledby={blocksLabelId}>{C.blocksHandoff}</p>
          </> : supportsBlocks ? <p>{C.blocksOnlyHandoff}</p> : null}
        </div>
        <PageCombobox collection={collection} apiRoute={surface.apiRoute}
          contentLocale={surface.contentLocale} standalone />
      </> : null}
    </> : step === 'setting' ? <>
      <h2>{C.chooseSetting}</h2>
      <fieldset><legend>{C.setting}</legend>{surface.flagPoints.map(setting => <label key={setting.id} className="xp-new-test-choice">
        <input type="radio" name="setting" checked={pointId === setting.id} onChange={() => {
          if (pointId !== setting.id) { setPointId(setting.id); setName(setting.label) }
        }} />{setting.label}{setting.description ? <span>{setting.description}</span> : null}
      </label>)}</fieldset>
      <fieldset aria-describedby="xp-new-people-help"><legend>{C.people}</legend>
        <label><input type="radio" name="people" checked={unitType === 'visitor'} onChange={() => setUnitType('visitor')} />{C.visitors}</label>
        <label><input type="radio" name="people" checked={unitType === 'user'} onChange={() => setUnitType('user')} />{C.users}</label>
      </fieldset><p id="xp-new-people-help">{C.peopleHelp}</p>
      <details open={advanced} onToggle={event => setAdvanced(event.currentTarget.open)}><summary>{C.advanced}</summary>
        <Select id="xp-new-group" label={C.group} aria-describedby="xp-new-group-help" disabled={layerState !== 'ready'}
          value={layer === undefined ? '' : layers.findIndex(item => item.id === layer)} onChange={event => setLayer(event.currentTarget.value === '' ? undefined : layers[Number(event.currentTarget.value)]?.id)}>
          <option value="">{C.noGroup}</option>{layers.map((item, index) => <option key={index} value={index}>{item.name}</option>)}
        </Select><p id="xp-new-group-help">{C.groupHelp}</p>
        {layerState === 'loading' ? <p role="status">{C.groupsLoading}</p> : layerState === 'error' ? <p role="alert">{C.groupsError}{' '}<Button size="sm" onClick={() => setLayerRetry(value => value + 1)}>{C.retry}</Button></p> : null}
      </details>
    </> : <form id={`${id}-details`} className="xp-new-test-form" onSubmit={event => { event.preventDefault(); void submit() }}>
      <h2>{C.nameQuestion}</h2>
      <TextInput id={`${id}-name`} label={C.name} required value={name} disabled={pending} onChange={event => setName(event.currentTarget.value)} />
      <Textarea id={`${id}-hypothesis`} label={C.hypothesis} value={hypothesis} disabled={pending} onChange={event => setHypothesis(event.currentTarget.value)} />
      {error ? <p role="alert">{error}</p> : null}
    </form>}
    <div className="xp-new-test-actions">
      {/* With one kind there is no earlier step: Back would only leave, which the breadcrumb already does. */}
      {kinds === 1 && !(step === 'name' && kind === 'flag') ? null : <Button variant="secondary" disabled={pending} onClick={() => {
        if (step === 'kind') router.push(surfaceUrls.home(surface.adminRoute))
        else if (step === 'name' && kind === 'flag') { setError(''); setStep('setting') }
        else changeKind()
      }}>{C.back}</Button>}
      {step === 'setting' ? <Button variant="primary" disabled={!point} onClick={() => setStep('name')}>{C.next}</Button> : step === 'name'
        ? <Button type="submit" form={`${id}-details`} variant="primary" busy={pending} disabled={!name.trim()}>{pending ? C.creating : C.createTest}</Button> : null}
    </div>
  </div>
}
