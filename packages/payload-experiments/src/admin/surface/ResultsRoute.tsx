'use client'

import { useEffect, useState } from 'react'
import type { DocId } from '../../types/contracts.js'
import type { SurfaceProps } from '../../testSurface/surface/contracts.js'
import { useTestDocument } from '../../testSurface/surface/useTestDocument.js'
import { ResultsHeader, ReaderResultsShell, ResultsLoadingPage } from './results/ResultsHeader.js'
import { ResultsBody } from '../../testSurface/surface/results/ResultsBody.js'
import { TEST_PAGE as C } from '../../testSurface/copy/testPage.js'
import { Button } from '../../ui/Button.js'
import '../../testSurface/surface/test/testPage.css'

export function ResultsRoute(props: { id: DocId; surface: SurfaceProps; onTitleChange?: (title: string) => void }) {
  // Results-only readers cannot load the manager-only experiment or preflight.
  return props.surface.canManage ? <ManagedResults {...props} /> : <ResultsBody {...props} renderLoading={skeleton => <ResultsLoadingPage surface={props.surface}>{skeleton}</ResultsLoadingPage>}
    renderPage={({ children, data }) => <ReaderResultsShell surface={props.surface} data={data}>{children}</ReaderResultsShell>} />
}

function ManagedResults({ id, surface, onTitleChange }: { id: DocId; surface: SurfaceProps; onTitleChange?: (title: string) => void }) {
  const test = useTestDocument(id, { apiRoute: surface.apiRoute, contentLocale: surface.contentLocale })
  useEffect(() => { if (test.doc?.name) onTitleChange?.(test.doc.name) }, [test.doc?.name, onTitleChange])
  const [resultsVersion, setResultsVersion] = useState(0)
  // Add-goal changes metrics while status, phase and allocation stay the same.
  const bodyKey = test.doc ? JSON.stringify([test.doc.status, test.doc.phase, test.doc.allocation, test.doc.metrics, test.doc.schedule]) : 'loading'
  if (test.loadState === 'ready' && test.doc) return <ResultsBody documentVersion={bodyKey} liveDocument={test.doc} statusReadPending={test.statusReadPending} preflight={test.preflight} id={id} surface={surface}
    onRecomputed={() => setResultsVersion(value => value + 1)}
    onChanged={transition => { if (transition) test.acceptTransition?.(transition); void test.reload() }}
    renderLoading={skeleton => <ResultsLoadingPage surface={surface}>{skeleton}</ResultsLoadingPage>}
    renderPage={parts => <ResultsHeader key={test.doc!.id} test={test} surface={surface} resultsVersion={resultsVersion} {...parts} />} />
  // The test and then its results load behind one skeleton: no header first, then the body.
  if (test.loadState === 'loading' && !test.preflightRead?.message) return <ResultsLoadingPage surface={surface} />
  return <ReaderResultsShell surface={surface}><div className="xp-test-page">
    <p role="status">{test.preflightRead?.message ?? (test.loadState === 'loading' ? C.loading : C.error)}</p>
    {test.preflightRead?.retry ? <Button onClick={() => void test.reload()}>{C.retry}</Button> : null}
    {test.loadState === 'error' ? <ResultsBody id={id} surface={{ ...surface, canManage: false }} /> : null}
  </div></ReaderResultsShell>
}
