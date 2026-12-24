'use client'
import { useEffect, useState, type ReactNode } from 'react'
import { useRouter } from 'next/navigation.js'
import { formatAdminURL } from 'payload/shared'
import type { DocId } from '../../../types/contracts.js'
import type { SurfaceProps } from '../../../testSurface/surface/contracts.js'
import { canStartTest, hasBrowserWritablePrimary, readyToStart } from '../../../testSurface/readinessRead.js'
import { useTestDocument } from '../../../testSurface/surface/useTestDocument.js'
import { CopyRoute } from '../../../testSurface/surface/pagePicker/CopyRoute.js'
import { PageCombobox } from '../../../testSurface/surface/pagePicker/PageCombobox.js'
import { testPageCollection, controlFirst } from '../../../testSurface/surface/pagePicker/pagePicker.model.js'
import { NEW_TEST_COPY as C } from '../../copy/newTest.js'
import { READINESS_COPY } from '../../../testSurface/copy/readiness.js'
import { METRICS_COPY } from '../../../testSurface/copy/metrics.js'
import { TEST_PAGE } from '../../../testSurface/copy/testPage.js'
import { SURFACE_COPY } from '../../../testSurface/copy/surface.js'
import { pageStepCopy } from '../../../testSurface/copy/pages.js'
import { READINESS, nextStep, pageReadinessContext, readinessArm } from '../../../testSurface/surface/readiness/readiness.model.js'
import { FieldErrors } from '../../../testSurface/surface/test/fields.js'
import { ScheduleSection } from '../../../testSurface/surface/test/ScheduleSection.js'
import { useScheduleClock } from '../../../testSurface/format/useScheduleClock.js'
import { actionWaitMessage, SaveStatus } from '../../../testSurface/surface/readiness/SaveStatus.js'
import { availableActions, type ExperimentAction } from '../../../testSurface/actions/actions.model.js'
import { LifecycleDialog } from '../../../testSurface/actions/LifecycleAction.js'
import { Button } from '../../../ui/Button.js'
import { Banner } from '../../../ui/Feedback.js'
import { Select } from '../../../ui/Select.js'
import '../../../testSurface/surface/test/testPage.css'
import './newTest.css'

/** One session stays mounted across Collection, all page steps and Review. */
export function PageWizard({ id, surface, kindChip }: { id: DocId; surface: SurfaceProps; kindChip?: (busy: boolean) => ReactNode }) {
  const router = useRouter()
  const collections = surface.pageCollections ?? []
  const [copying, setCopying] = useState(false)
  const [confirmation, setConfirmation] = useState<ExperimentAction | null>(null)
  const [step, setStep] = useState(collections.length > 1 ? 'collection' : 'control')
  const test = useTestDocument(id, { apiRoute: surface.apiRoute, contentLocale: surface.contentLocale })
  const now = useScheduleClock(test.doc ? [test.doc] : [], surface.timeZone)
  const testUrl = formatAdminURL({ adminRoute: surface.adminRoute, path: `/experiments/${encodeURIComponent(String(id))}` })
  useEffect(() => { if (step === 'review') void test.refreshPreflight() }, [step, test.refreshPreflight])
  const leave = () => router.push(testUrl)
  if (test.loadState === 'loading') return <p role="status">{TEST_PAGE.loading}</p>
  if (!test.doc || test.loadState !== 'ready') return <div><p role="alert">{test.preflightRead?.message ?? TEST_PAGE.error}</p>{test.preflightRead?.retry ? <Button onClick={() => void test.reload()}>{TEST_PAGE.retry}</Button> : null}<Button onClick={leave}>{C.backToTest}</Button></div>
  const doc = test.doc
  const collection = testPageCollection(collections, doc, test.preflight?.pagePlacements)
  const arms = controlFirst(doc.arms).filter(arm => arm.kind !== 'holdout')
  const steps = [...(collections.length > 1 ? ['collection'] : []), ...arms.map(arm => arm.key), 'review']
  const arm = arms.find(item => item.key === step)
  const ctx = pageReadinessContext(doc, test.preflight, surface)
  const next = nextStep(test.preflight, ctx)
  const ready = readyToStart(test, surface.editorPlacementMessage)
  const start = ready ? availableActions({ ...doc, now, timeZone: surface.timeZone, canManage: surface.canManage }).find(action => action.id === 'start') : undefined
  const busy = test.hasUnsaved || test.saving === 'saving' || copying
  const jump = (section: string, key?: string) => {
    if (section === 'versions') setStep(key ?? arms.find(item => !item.pageTarget)?.key ?? 'control')
    else router.push(`${testUrl}#section-${section}`)
  }
  const picker = arm && collection ? <PageCombobox key={`${collection.slug}/${arm.key}`} collection={collection} test={test} armKey={arm.key} apiRoute={surface.apiRoute} contentLocale={surface.contentLocale} standalone /> : null
  return <div className="xp-new-test xp-page-wizard">
    {kindChip?.(busy)}
    <div className="xp-page-wizard-heading"><h2>{step === 'collection' ? C.collection : step === 'review' ? C.review : arm?.kind === 'control' ? C.original : pageStepCopy(arm?.label ?? '')}</h2>
    <SaveStatus test={test} messageInBlockerList={step === 'review' && !!test.preflight && !test.preflightError} /></div>
    {test.errors._section ? <p role="alert">{test.errors._section}</p> : null}
    {step === 'collection' ? <div className="xp-new-test-collection">
      <Select id="xp-wizard-page-type" label={C.pageType} value={doc.pageCollection ?? ''} disabled={busy} onChange={event => {
        test.stage({ pageCollection: event.currentTarget.value }); void test.commit()
      }}>
        <option value="" disabled>{C.choosePageType}</option>
        {collections.map(entry => <option key={entry.slug} value={entry.slug}>{entry.label}</option>)}
      </Select>
    </div> : step === 'review' ? <div className="xp-page-wizard-review">
      <ScheduleSection test={test} surface={surface} />
      <ul className="xp-page-wizard-checks">{test.preflight?.checks.map((check, index) => {
        if (!Object.hasOwn(READINESS, check.code)) return check.ok ? null : <li key={`${check.code}/${index}`}>{SURFACE_COPY.next}</li>
        const row = READINESS[check.code]
        const sentence = row.next(check.detail, ctx)
        const label = typeof row.nextStep === 'function' ? row.nextStep(check.detail, ctx) : row.nextStep
        return sentence && !check.ok ? <li key={`${check.code}/${index}`}>
          <div className="xp-ui-button-group"><span>{sentence}</span>
            {label ? <Button onClick={() => jump(row.section, readinessArm(check.code, check.detail, ctx))}>{label}</Button> : null}
          </div>
        </li> : null
      })}</ul>
      {!test.statusReadPending && hasBrowserWritablePrimary(test.preflight, doc.metrics?.primary)
        ? <Banner tone="warning">{METRICS_COPY.browserWritablePrimary}</Banner> : null}
      {ready ? <p>{READINESS_COPY.ready}</p> : null}
      {confirmation ? <LifecycleDialog test={test} surface={surface} action={confirmation} onClose={() => setConfirmation(null)} onSuccess={leave} /> : null}
    </div> : arm?.kind === 'control' ? <><p className="xp-new-test-help">{C.originalHelp}</p>{picker}</> : collection && arm ? <CopyRoute key={`${collection.slug}/${arm?.key}`} collection={collection} arm={arm} test={test} surface={surface} onBusy={setCopying}>{picker}</CopyRoute> : null}
    {arm ? <FieldErrors test={test} path={`arms.${doc.arms.findIndex(item => item.key === arm.key)}.pageTarget`} /> : null}
    <div className="xp-new-test-actions">
      <Button variant="secondary" disabled={busy} onClick={() => {
        const previous = steps[steps.indexOf(step) - 1]
        if (previous) setStep(previous); else leave()
      }}>{C.back}</Button>
      <Button variant="quiet" disabled={busy} onClick={leave}>{C.backToTest}</Button>
      {step !== 'review' ? <Button variant="primary" disabled={busy || (step === 'collection' && !collection)} onClick={() => setStep(steps[steps.indexOf(step) + 1] ?? 'review')}>{C.next}</Button> : <Button variant="primary" disabled={busy || test.preflightPending || !test.preflight || test.statusReadPending || ready && (!start || !canStartTest(test, surface.editorPlacementMessage) || !!actionWaitMessage(test))} onClick={event => {
        if (start) { event.currentTarget.focus(); setConfirmation(start) }
        else if (next) jump(next.section, next.arm)
      }}>{start?.label ?? C.finishSetup}</Button>}
    </div>
    {test.errors.pageCollection ? <p role="alert">{test.errors.pageCollection}</p> : null}
  </div>
}
