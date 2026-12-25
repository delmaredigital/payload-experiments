// @vitest-environment jsdom
import '../../../_helpers/popover.js'
import { changeField, openSelect } from '../../../_helpers/select.js'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'
vi.mock('@payloadcms/ui', async () => (await import('../../_helpers/payloadUiMock.js')).payloadUiMock())
import type { SurfaceProps } from '../../../../src/testSurface/surface/contracts.js'
import { PAGE_COPY } from '../../../../src/testSurface/copy/pages.js'
import type { BlockPageCollection } from '../../../../src/types/surface.js'
import { NewTest } from '../../../../src/admin/surface/newTest/NewTest.js'

const push = vi.hoisted(() => vi.fn())
vi.mock('next/navigation.js', () => ({ useRouter: () => ({ push }) }))
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.clearAllMocks() })
const surface: SurfaceProps = {
  adminRoute: '/control', apiRoute: '/data', canManage: true, canReadResults: true, isAdmin: false,
  flagPoints: [{ id: 'welcome', label: 'Welcome message', description: 'The greeting people see.', params: {}, defaultParams: {}, effectiveDefaults: {} }],
  metricSources: [], attributeKeys: {}, admin: { descriptions: { block: 'Our page content.', setting: 'Our site choices.' } },
}
const pages: BlockPageCollection = { slug: 'pages', label: 'Pages', editors: ['puck'] }
const response = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })
function settingStep() {
  const choice = screen.queryByRole('button', { name: /A setting/ })
  if (choice) fireEvent.click(choice)
  fireEvent.click(screen.getByRole('radio', { name: /Welcome message/ }))
}
function nameStep() { settingStep(); fireEvent.click(screen.getByRole('button', { name: 'Next' })) }

test('offers only configured cards with host descriptions, and a useful empty state', () => {
  const view = render(<NewTest surface={surface} blockPageCollections={[pages]} />)
  expect(screen.getByText('Our site choices.')).toBeTruthy()
  expect(screen.getByText('Our page content.')).toBeTruthy()
  view.rerender(<NewTest surface={{ ...surface, flagPoints: [] }} />)
  expect(screen.queryByText('What do you want to test?')).toBeNull()
  expect(screen.getByText('A developer needs to set up pages or settings before you can create a test.')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Back' }))
  expect(push).toHaveBeenCalledWith('/control/collections/xp-experiments')
})
test('a setting alone goes straight to selection with no Back to a step that was skipped', () => {
  render(<NewTest surface={surface} />)
  expect(screen.getByRole('radio', { name: /Welcome message/ })).toBeTruthy()
  expect(screen.queryByText('What do you want to test?')).toBeNull()
  expect(screen.queryByRole('button', { name: 'Back' })).toBeNull()
  // The name step still steps back to the setting.
  nameStep()
  fireEvent.click(screen.getByRole('button', { name: 'Back' }))
  expect(screen.getByRole('radio', { name: /Welcome message/ })).toBeTruthy()
})
test('a block-only site opens the page list without the skipped step’s heading, a Back, or an editor name on every row', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => response({ docs: [{ id: 1, title: 'Welcome', address: '/welcome', editor: 'puck', editorUrl: '/editor/1', status: 'published' }], hasNextPage: false })))
  render(<NewTest surface={{ ...surface, flagPoints: [] }} blockPageCollections={[pages]} />)
  const row = await screen.findByRole('link', { name: /Welcome/ })
  expect(screen.queryByRole('heading', { name: 'A block on a page' })).toBeNull()
  expect(screen.queryByRole('button', { name: 'Back' })).toBeNull()
  expect(row.textContent).not.toContain(PAGE_COPY.puckEditor)
})
test('pages that can use either editor still name the editor on each row', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => response({ docs: [{ id: 1, title: 'Welcome', address: '/welcome', editor: 'puck', editorUrl: '/editor/1', status: 'published' }], hasNextPage: false })))
  render(<NewTest surface={{ ...surface, flagPoints: [] }} blockPageCollections={[{ ...pages, editors: ['puck', 'blocks'] }]} />)
  expect((await screen.findByRole('link', { name: /Welcome/ })).textContent).toContain(PAGE_COPY.puckEditor)
})
test('single-editor page types show only their own steps and link to the editor', async () => {
  const fetcher = vi.fn(async (url: string) => response({ docs: url.includes('stories')
    ? [{ id: 'story', title: 'Story', address: '/story', editor: 'blocks', editorUrl: '/stories/story', status: 'draft' }]
    : [{ id: 1, title: 'Welcome', address: '/welcome', editor: 'puck', editorUrl: '/editor/1', status: 'published' }],
  hasNextPage: false }))
  vi.stubGlobal('fetch', fetcher)
  const { container } = render(<NewTest surface={surface} blockPageCollections={[pages, { slug: 'stories', label: 'Stories', editors: ['blocks'] }]} />)
  expect(fetcher).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: /A block on a page/ }))
  expect(document.activeElement).toBe(screen.getByRole('searchbox'))
  const help = container.querySelector<HTMLElement>('.xp-new-test-help')!
  expect(Array.from(help.querySelectorAll('p'), paragraph => paragraph.textContent)).toEqual([
    'Open the page you want to test, then follow these steps in the editor.',
  ])
  expect(within(help).getAllByRole('listitem').map(item => item.textContent)).toEqual([
    'Add a Test block to the page.', 'Choose Set up test in the sidebar.',
  ])
  expect((await screen.findByRole('link', { name: /Welcome.*welcome/ })).getAttribute('href')).toBe('/editor/1')
  expect(fetcher).toHaveBeenCalledOnce()
  changeField(screen.getByRole('combobox', { name: 'Page type' }), { target: { value: 'stories' } })
  expect((await screen.findByRole('link', { name: /Story.*story/ })).getAttribute('href')).toBe('/stories/story')
  expect(help.textContent).toBe("Open the page you want to test, then choose 'Test a block on this page' to pick the block to test.")
  expect(within(help).queryByRole('list')).toBeNull()
  expect(screen.queryByRole('link', { name: /Welcome/ })).toBeNull()
  expect(fetcher.mock.calls.map(([url]) => url)).toEqual([
    '/data/xp/pages?collection=pages&page=1&mode=block', '/data/xp/pages?collection=stories&page=1&mode=block',
  ])
  fireEvent.click(screen.getByRole('button', { name: 'Back' }))
  expect(screen.getByRole('heading', { name: 'What do you want to test?' })).toBeTruthy()
})
test('mixed-editor page types label both sets of steps with the picker’s editor names', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response({ docs: [], hasNextPage: false })))
  const { container } = render(<NewTest surface={surface} blockPageCollections={[{ ...pages, editors: ['puck', 'blocks'] }]} />)
  fireEvent.click(screen.getByRole('button', { name: /A block on a page/ }))
  await screen.findByText(PAGE_COPY.empty)

  const help = container.querySelector<HTMLElement>('.xp-new-test-help')!
  const instructions = within(help)
  const intro = instructions.getByText('Open the page you want to test, then follow the steps for its editor.')
  const puckLabelText = `Pages marked ${PAGE_COPY.puckEditor}:`
  const blocksLabelText = `Pages marked ${PAGE_COPY.blocksEditor}:`
  const puckLabel = instructions.getByText(puckLabelText, { selector: 'p' })
  const blocksLabel = instructions.getByText(blocksLabelText, { selector: 'p' })
  const steps = instructions.getByRole('list', { name: puckLabelText })
  const blocksStep = instructions.getByRole('group', { name: blocksLabelText })
  expect([...help.children]).toEqual([intro, puckLabel, steps, blocksLabel, blocksStep])
  expect(steps.getAttribute('aria-labelledby')).toBe(puckLabel.id)
  expect(blocksStep.getAttribute('aria-labelledby')).toBe(blocksLabel.id)
  expect(blocksStep.textContent).toBe("Choose 'Test a block on this page' to pick the block to test.")
  expect(steps.tagName).toBe('OL')
  expect(within(steps).getAllByRole('listitem').map(item => item.textContent)).toEqual([
    'Add a Test block to the page.', 'Choose Set up test in the sidebar.',
  ])
})
test('setting defaults to visitors, names from the setting, preserves answers on Back, and creates a complete body', async () => {
  const fetch = vi.fn().mockResolvedValueOnce(response({ docs: [] })).mockResolvedValueOnce(response({ doc: { id: 12, slug: 'a-warmer-welcome' } }))
  vi.stubGlobal('fetch', fetch)
  render(<NewTest surface={surface} />)
  settingStep()
  expect(screen.getByText('The greeting people see.')).toBeTruthy()
  expect((screen.getByRole('radio', { name: 'Visitors' }) as HTMLInputElement).checked).toBe(true)
  expect(screen.getByText('Advanced').closest('details')!.open).toBe(false)
  expect(fetch).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: 'Next' }))
  expect(screen.queryByText('Advanced')).toBeNull()
  expect((screen.getByLabelText('Name') as HTMLInputElement).value).toBe('Welcome message')
  changeField(screen.getByLabelText('Name'), { target: { value: 'A warmer welcome' } })
  changeField(screen.getByLabelText('Why are you testing this? (optional)'), { target: { value: 'More people will respond.' } })
  fireEvent.click(screen.getByRole('button', { name: 'Back' }))
  expect((screen.getByRole('radio', { name: /Welcome message/ }) as HTMLInputElement).checked).toBe(true)
  fireEvent.click(screen.getByRole('button', { name: 'Next' }))
  expect((screen.getByLabelText('Name') as HTMLInputElement).value).toBe('A warmer welcome')
  fireEvent.click(screen.getByRole('button', { name: 'Create' }))
  await waitFor(() => expect(push).toHaveBeenCalledWith('/control/experiments/12'))
  expect(JSON.parse(fetch.mock.calls[1]![1].body)).toEqual({ name: 'A warmer welcome', slug: 'a-warmer-welcome', kind: 'flag', unitType: 'visitor',
    exposurePolicy: 'manual', flagPoint: 'welcome', hypothesis: 'More people will respond.', arms: [
      { key: 'control', kind: 'control', label: 'Original', weight: 50 }, { key: 'variantA', kind: 'variant', label: 'Variant A', weight: 50 },
    ], allocation: 100, analysis: { plannedDurationDays: 28 } })
})
test.each([8, 'group-uuid'])('Advanced preserves the API layer id %s and signed-in choice', async layerId => {
  const fetch = vi.fn().mockResolvedValueOnce(response({ docs: [{ id: layerId, name: 'Homepage tests' }] }))
    .mockResolvedValueOnce(response({ docs: [] })).mockResolvedValueOnce(response({ doc: { id: 'uuid', slug: 'welcome-message' } }))
  vi.stubGlobal('fetch', fetch)
  render(<NewTest surface={{ ...surface, adminRoute: '/' }} />)
  settingStep()
  fireEvent.click(screen.getByRole('radio', { name: 'Signed-in users' }))
  const details = screen.getByText('Advanced').closest('details')!
  details.open = true; fireEvent(details, new Event('toggle'))
  await waitFor(() => expect((screen.getByRole('combobox', { name: 'Put this test in a group (optional)' }) as HTMLButtonElement).disabled).toBe(false))
  openSelect(screen.getByRole('combobox', { name: 'Put this test in a group (optional)' }))
  await screen.findByRole('option', { name: 'Homepage tests' })
  expect(fetch.mock.calls[0]![0]).toBe('/data/xp-layers?depth=0&limit=100&page=1')
  changeField(screen.getByRole('combobox', { name: 'Put this test in a group (optional)' }), { target: { value: '0' } })
  fireEvent.click(screen.getByRole('button', { name: 'Next' }))
  fireEvent.click(screen.getByRole('button', { name: 'Create' }))
  await waitFor(() => expect(push).toHaveBeenCalledWith('/experiments/uuid'))
  expect(JSON.parse(fetch.mock.calls[2]![1].body)).toMatchObject({ layer: layerId, unitType: 'user' })
})
test('a selected group can be cleared and is then omitted', async () => {
  const fetch = vi.fn().mockResolvedValueOnce(response({ docs: [{ id: 8, name: 'Group' }] }))
    .mockResolvedValueOnce(response({ docs: [] })).mockResolvedValueOnce(response({ doc: { id: 1, slug: 'welcome-message' } }))
  vi.stubGlobal('fetch', fetch)
  render(<NewTest surface={surface} />); settingStep()
  const details = screen.getByText('Advanced').closest('details')!
  details.open = true; fireEvent(details, new Event('toggle'))
  await waitFor(() => expect((screen.getByRole('combobox', { name: 'Put this test in a group (optional)' }) as HTMLButtonElement).disabled).toBe(false))
  openSelect(screen.getByRole('combobox', { name: 'Put this test in a group (optional)' }))
  await screen.findByRole('option', { name: 'Group' })
  const picker = screen.getByRole('combobox', { name: 'Put this test in a group (optional)' })
  changeField(picker, { target: { value: '0' } }); changeField(picker, { target: { value: '' } })
  fireEvent.click(screen.getByRole('button', { name: 'Next' })); fireEvent.click(screen.getByRole('button', { name: 'Create' }))
  await waitFor(() => expect(push).toHaveBeenCalled())
  expect(JSON.parse(fetch.mock.calls[2]![1].body)).not.toHaveProperty('layer')
})
test('refusals stay inline and creation can be tried again', async () => {
  const fetch = vi.fn().mockResolvedValueOnce(response({ docs: [] })).mockResolvedValueOnce(response({ errors: [{ message: 'The following field is invalid: flagPoint', data: { errors: [{ message: 'Choose another setting.' }] } }] }, 400))
  vi.stubGlobal('fetch', fetch)
  render(<NewTest surface={surface} />); nameStep()
  fireEvent.click(screen.getByRole('button', { name: 'Create' }))
  expect((await screen.findByRole('alert')).textContent).toBe('Choose another setting.')
  expect(push).not.toHaveBeenCalled()
  expect(fetch).toHaveBeenCalledTimes(2)
  expect((screen.getByRole('button', { name: 'Create' }) as HTMLButtonElement).disabled).toBe(false)
})
test('pending creation disables the controls and blocks a double submit', () => {
  const fetch = vi.fn().mockReturnValue(new Promise(() => {}))
  vi.stubGlobal('fetch', fetch)
  render(<NewTest surface={surface} />); nameStep()
  const create = screen.getByRole('button', { name: 'Create' })
  fireEvent.click(create); fireEvent.submit((create as HTMLButtonElement).form!)
  expect(fetch).toHaveBeenCalledOnce()
  expect((screen.getByRole('button', { name: 'Creating…' }) as HTMLButtonElement).disabled).toBe(true)
  expect((screen.getByRole('button', { name: 'Back' }) as HTMLButtonElement).disabled).toBe(true)
})


test.each(['network', 'json'])('%s failures show generic creation copy without navigating', async failure => {
  const fetch = vi.fn().mockResolvedValueOnce(response({ docs: [] }))
  if (failure === 'network') fetch.mockRejectedValueOnce(new Error('Failed to fetch'))
  else fetch.mockResolvedValueOnce(new Response('<html>Bad gateway</html>', { status: 502 }))
  vi.stubGlobal('fetch', fetch)
  render(<NewTest surface={surface} />); nameStep()
  fireEvent.click(screen.getByRole('button', { name: 'Create' }))
  expect((await screen.findByRole('alert')).textContent).toBe("Couldn't create the test. Try again.")
  expect(push).not.toHaveBeenCalled()
  expect((screen.getByRole('button', { name: 'Create' }) as HTMLButtonElement).disabled).toBe(false)
})

test.each([
  [{ errors: [{ message: 'The following field is invalid: flagPoint' }] }, false, "Couldn't create the test. Try again."],
  [{ errors: [{ message: 'The following field is invalid: slug', data: { errors: [{ path: 'slug', message: 'Value must be unique' }] } }] }, true, 'This name is too close to an existing test. Choose a different name.'],
])('refusals hide the outer Payload field wrapper', async (body, collision, message) => {
  const fetch = vi.fn().mockResolvedValueOnce(response({ docs: [] })).mockResolvedValueOnce(response(body, 400))
  if (collision) fetch.mockResolvedValueOnce(response({ docs: [] })).mockResolvedValueOnce(response(body, 400))
  vi.stubGlobal('fetch', fetch)
  render(<NewTest surface={surface} />); nameStep()
  fireEvent.click(screen.getByRole('button', { name: 'Create' }))
  expect((await screen.findByRole('alert')).textContent).toBe(message)
  expect(push).not.toHaveBeenCalled()
  expect(fetch).toHaveBeenCalledTimes(collision ? 4 : 2)
})

test('Advanced lists all 150 layers across two pages', async () => {
  const layers = Array.from({ length: 150 }, (_, id) => ({ id, name: `Group ${id}` }))
  const fetch = vi.fn(async (url: string) => {
    const page = Number(new URL(url, 'https://example.test').searchParams.get('page'))
    return response({ docs: layers.slice((page - 1) * 100, page * 100), hasNextPage: page < 2 })
  })
  vi.stubGlobal('fetch', fetch)
  render(<NewTest surface={surface} />)
  settingStep()
  const details = screen.getByText('Advanced').closest('details')!
  details.open = true; fireEvent(details, new Event('toggle'))
  await waitFor(() => expect((screen.getByRole('combobox', { name: 'Put this test in a group (optional)' }) as HTMLButtonElement).disabled).toBe(false))
  openSelect(screen.getByRole('combobox', { name: 'Put this test in a group (optional)' }))
  await screen.findByRole('option', { name: 'Group 149' })
  expect(screen.getAllByRole('option')).toHaveLength(151)
  expect(fetch).toHaveBeenCalledTimes(2)
})

test('whole-page card is conditional and shows the host example', () => {
  const view = render(<NewTest surface={surface} />)
  expect(screen.queryByRole('button', { name: /A whole page/ })).toBeNull()
  view.rerender(<NewTest surface={{ ...surface, pageCollections: [{ slug: 'pages', label: 'Pages', contentChecks: true }], admin: { descriptions: { page: 'Try a new welcome page.' } } }} />)
  const card = screen.getByRole('button', { name: /^A whole page/ })
  expect(card.querySelector('span')?.textContent).toBe('Try a new welcome page.')
  expect(card.querySelectorAll('span')).toHaveLength(1)
  expect(screen.queryByText('Show different versions of a whole page at the same address, and see which one works better.')).toBeNull()
  expect(screen.getByText('Try a new welcome page.')).toBeTruthy()
})
test('returning from Setting never carries a hidden layer into page creation', async () => {
  const fetcher = vi.fn().mockResolvedValueOnce(response({ docs: [{ id: 8, name: 'Signed-in group' }] }))
    .mockResolvedValueOnce(response({ docs: [] })).mockResolvedValueOnce(response({ doc: { id: 1, slug: 'welcome-message' } })).mockResolvedValue(response({}))
  vi.stubGlobal('fetch', fetcher)
  render(<NewTest surface={{ ...surface, pageCollections: [{ slug: 'pages', label: 'Pages', contentChecks: true }] }} />)
  settingStep()
  const details = screen.getByText('Advanced').closest('details')!
  details.open = true; fireEvent(details, new Event('toggle'))
  await waitFor(() => expect((screen.getByRole('combobox', { name: 'Put this test in a group (optional)' }) as HTMLButtonElement).disabled).toBe(false))
  openSelect(screen.getByRole('combobox', { name: 'Put this test in a group (optional)' }))
  await screen.findByRole('option', { name: 'Signed-in group' })
  changeField(screen.getByRole('combobox', { name: 'Put this test in a group (optional)' }), { target: { value: '0' } })
  fireEvent.click(screen.getByRole('button', { name: 'Back' }))
  fireEvent.click(screen.getByRole('button', { name: /A whole page/ }))
  fireEvent.click(screen.getByRole('button', { name: 'Create' }))
  await waitFor(() => expect(fetcher.mock.calls.some(([, init]) => init?.method === 'POST')).toBe(true))
  const body = JSON.parse(fetcher.mock.calls.find(([, init]) => init?.method === 'POST')![1].body)
  expect(body).not.toHaveProperty('layer')
  expect(body).toMatchObject({ kind: 'page', unitType: 'visitor', exposurePolicy: 'pageview' })
})

test('the chosen kind can be changed and Back precedes the primary action', () => {
  render(<NewTest surface={surface} blockPageCollections={[pages]} />)
  settingStep()
  expect(document.querySelector('.xp-tests-kind')).toBeNull()
  const back = screen.getByRole('button', { name: 'Back' })
  const next = screen.getByRole('button', { name: 'Next' })
  expect(back.parentElement).toBe(next.parentElement)
  expect(back.nextElementSibling).toBe(next)
  fireEvent.click(next)
  expect(back.parentElement).toBe(screen.getByRole('button', { name: 'Create' }).parentElement)
  fireEvent.click(back)
  fireEvent.click(screen.getByRole('button', { name: 'Back' }))
  expect(screen.getByRole('heading', { name: 'What do you want to test?' })).toBeTruthy()
})
