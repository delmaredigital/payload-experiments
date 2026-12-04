// @vitest-environment jsdom
import '../../../_helpers/popover.js'
import { useState } from 'react'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'
import { changeField } from '../../../_helpers/select.js'
import { useTestDocument } from '../../../../src/testSurface/surface/useTestDocument.js'
import { preflight, props } from '../readiness/fixtures.js'
import { TargetingSection } from '../../../../src/testSurface/surface/test/TargetingSection.js'
import type { SectionProps } from '../../../../src/testSurface/surface/contracts.js'
import type { CohortSourceRound } from '../../../../src/types/endpoints.js'
import { writeCohortRule } from '../../../../src/cohorts/rule.js'

vi.mock('@payloadcms/ui', async () => (await import('../../_helpers/payloadUiMock.js')).payloadUiMock())
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

const latest: CohortSourceRound = {
  phase: 3, startedAt: '2026-10-25', endedAt: null, closedAt: null,
  arms: [{ key: 'control', label: 'New original', kind: 'control' }], goals: [{ metricId: 1, name: 'Signed up' }],
  estimate: { computedAt: '2026-10-26', perArm: { control: { exposed: 1240, converters: { 1: 320 } } } },
}
const earlier: CohortSourceRound = { ...latest, phase: 2, startedAt: '2026-10-03', endedAt: '2026-10-24', closedAt: '2026-10-25',
  arms: [{ key: 'control', label: 'Old original', kind: 'control' }, { key: 'variantA', label: 'Short form', kind: 'variant' }],
  estimate: { ...latest.estimate!, perArm: { ...latest.estimate!.perArm, variantA: { exposed: 0, converters: { 1: 0 } } } },
}
const attribute = { attribute: 'path', op: 'eq', value: '/old' } as const
function setup(rounds = [latest, earlier]) {
  const fetcher = vi.fn(async () => Response.json({ docs: [{ id: 'source', name: 'Signup', status: 'running', unitType: 'visitor', rounds }] }))
  vi.stubGlobal('fetch', fetcher)
  const p = props({ targeting: [attribute] })
  const stage = vi.fn(p.test.stage)
  function Harness() {
    const [doc, setDoc] = useState(p.test.doc!)
    const test: SectionProps['test'] = { ...p.test, doc, stage: patch => {
      setDoc(current => ({ ...current, ...patch }))
      return stage(patch)
    } }
    return <TargetingSection test={test} surface={p.surface} />
  }
  render(<Harness />)
  return stage
}
async function addSource() {
  fireEvent.click(screen.getByRole('button', { name: 'Add people from an earlier test' }))
  expect(screen.getByText('Choose at least one version.')).toBeTruthy()
  const search = screen.getByRole('combobox', { name: 'Test' })
  fireEvent.keyDown(search, { key: 'ArrowDown' })
  await screen.findByRole('option', { name: /Signup.*Running.*2 rounds/ })
  fireEvent.keyDown(search, { key: 'ArrowDown' })
  fireEvent.keyDown(search, { key: 'Enter' })
}
const button = (name: string) => screen.getByRole<HTMLButtonElement>('button', { name })
const select = (name: string, value: string) => changeField(screen.getByRole('combobox', { name }), { target: { value } })

test('picking a test, round, versions, goal and outcome saves the flattened rule in place', async () => {
  const stage = setup()
  await addSource()
  expect(stage).not.toHaveBeenCalled()
  fireEvent.click(button('New original'))
  expect(stage).toHaveBeenLastCalledWith({ targeting: [attribute, writeCohortRule({
    kind: 'cohort', experiment: 'source', phase: 'latest', arms: ['control'], include: true,
  })] })
  select('Outcome', '1')
  expect(button("Didn't complete it").disabled).toBe(true)
  expect(screen.getByText(/wait until 24 hours/)).toBeTruthy()
  select('Round', '2')
  fireEvent.click(button('Old original'))
  fireEvent.click(button('Short form'))
  select('Outcome', '1')
  fireEvent.click(button("Didn't complete it"))
  expect(stage).toHaveBeenLastCalledWith({ targeting: [attribute, writeCohortRule({
    kind: 'cohort', experiment: 'source', phase: 2, arms: ['control', 'variantA'], include: true, goal: { metricId: '1', completed: false },
  })] })
})

test('size follows the selected outcome, versions and inclusion choice', async () => {
  setup()
  await addSource()
  expect(screen.getByText('This group grows while Signup runs.')).toBeTruthy()
  select('Round', '2')
  fireEvent.click(button('Old original'))
  expect(screen.getByText('About 1,200 people')).toBeTruthy()
  select('Outcome', '1')
  expect(screen.getByText('About 320 people')).toBeTruthy()
  fireEvent.click(button("Didn't complete it"))
  expect(screen.getByText('About 920 people')).toBeTruthy()
  fireEvent.click(button('Everyone except these people'))
  expect(screen.getByText('Leaves out about 920 people')).toBeTruthy()
})

test('a source without results shows no audience number', async () => {
  setup([{ ...latest, estimate: undefined }, earlier])
  await addSource()
  fireEvent.click(button('New original'))
  expect(screen.getByText('Size shows after the first results run.')).toBeTruthy()
  expect(screen.queryByText(/^About \d/)).toBeNull()
})

test('a refused first save leaves the pending rule in place and retries the same ordered patch', async () => {
  const p = props({ targeting: [attribute], updatedAt: '2026-12-01T00:00:00Z' })
  const patches: unknown[] = []
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    if (init?.method === 'PATCH') {
      const patch = JSON.parse(init.body as string)
      patches.push(patch)
      if (patches.length === 1) return Response.json({ errors: [{ data: { errors: [
        { path: 'targeting.1.arms', message: 'Try this version again.' },
      ] } }] }, { status: 400 })
      return Response.json({ doc: { ...p.test.doc, ...patch } })
    }
    if (url.includes('cohort-sources')) return Response.json({ docs: [
      { id: 'source', name: 'Signup', status: 'running', unitType: 'visitor', rounds: [latest, earlier] },
    ] })
    if (url.includes('/preflight')) return Response.json(preflight())
    return Response.json(p.test.doc)
  }))
  function Harness() {
    const test = useTestDocument('xp1', { apiRoute: p.surface.apiRoute })
    return test.doc ? <><TargetingSection test={test} surface={p.surface} />
      <output>{test.hasUnsaved ? 'Unsaved audience' : 'No unsaved audience'}</output></> : null
  }
  render(<Harness />)
  await screen.findByText('No unsaved audience')
  await addSource()
  expect(screen.getByText('Unsaved audience')).toBeTruthy()
  fireEvent.click(button('New original'))
  expect(await screen.findByText('Try this version again.')).toBeTruthy()
  expect(button('New original').getAttribute('aria-pressed')).toBe('true')
  fireEvent.click(button('Try saving again'))
  await waitFor(() => expect(patches).toHaveLength(2))
  expect(patches[0]).toEqual(patches[1])
  expect(await screen.findByText('No unsaved audience')).toBeTruthy()
  expect(button('New original').getAttribute('aria-pressed')).toBe('true')
})

test('a locked audience shows the saved summary without editing controls', () => {
  const rule = { kind: 'cohort', experiment: 'source', phase: 2, arms: ['control'], include: true } as const
  const targeting = [{ ...rule, arms: [...rule.arms] }]
  const p = props({ status: 'running', targeting })
  p.test.preflight!.cohortSummaries = [{ rule: targeting[0]!, summary: 'People who saw the old form in Signup.' }]
  render(<TargetingSection {...p} />)
  expect(screen.getByText('People who saw the old form in Signup.')).toBeTruthy()
  expect(screen.queryByRole('combobox', { name: 'Test' })).toBeNull()
  expect(screen.queryByRole('button', { name: 'Add people from an earlier test' })).toBeNull()
})

test('without phase access the round shows only "Latest round", with no number, dates or round count', async () => {
  const hidden: CohortSourceRound = { ...latest, phase: null, startedAt: null, endedAt: null, closedAt: null, estimate: undefined }
  setup([hidden])
  fireEvent.click(screen.getByRole('button', { name: 'Add people from an earlier test' }))
  const search = screen.getByRole('combobox', { name: 'Test' })
  fireEvent.keyDown(search, { key: 'ArrowDown' })
  const option = await screen.findByRole('option', { name: /Signup/ })
  expect(option.textContent).not.toMatch(/round/i)
  fireEvent.keyDown(search, { key: 'ArrowDown' })
  fireEvent.keyDown(search, { key: 'Enter' })
  const round = await screen.findByRole('combobox', { name: 'Round' })
  expect(round.textContent).toContain('Latest round')
  expect(round.textContent).not.toMatch(/round \d|Oct/)
  expect(screen.getByText('Size shows after the first results run.')).toBeTruthy()
})
