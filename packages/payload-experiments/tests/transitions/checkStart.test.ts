import { describe, expect, test } from 'vitest'
import { checkStart, ARM_CHECK_ORDER } from '../../src/transitions/checkStart.js'
import type { CheckStartInput } from '../../src/transitions/checkStart.js'
import type { Arm } from '../../src/types/contracts.js'
import { defaultArms } from '../../src/collections/experiments/armInvariants.js'

export function ready(): CheckStartInput {
  return { experiment: { id: 1, slug: 'hero', kind: 'block', status: 'draft', unitType: 'visitor', arms: defaultArms('block'),
    allocation: 50, exposurePolicy: 'render', metrics: { primary: 2 }, analysis: { plannedDurationDays: 14 } },
    metrics: [{ id: 2, source: 'signup' }], metricSources: [{ id: 'signup', keyedBy: 'user' }],
    placements: [{ collection: 'pages', id: 1, title: 'Home', published: true, slots: { control: 1, variantA: 1, variantB: 0, variantC: 0 } }],
  }
}
function flag(input: CheckStartInput) {
  input.experiment.kind = 'flag'; input.experiment.flagPoint = 'cta'
  input.flagPoints = [{ id: 'cta', label: 'CTA', defaultParams: {}, params: { title: { type: 'text', label: 'Title', required: true } } }]
  input.experiment.arms = defaultArms('flag').map(arm => ({ ...arm, params: { title: 'Hello' } }))
}
const cases: Array<[string, (input: CheckStartInput) => void]> = [
  ['invalid-status', i => { i.experiment.status = 'running' }],
  ['weights-total', i => { i.experiment.arms[0]!.weight = 12 }],
  ['control-count', i => { i.experiment.arms = [] }],
  ['control-first', i => { i.experiment.arms.reverse() }],
  ['holdout-count', i => { i.experiment.arms.push(...[0, 1].map(() => ({ key: 'holdout', kind: 'holdout', label: 'Holdout', weight: 0 } as Arm))) }],
  ['holdout-last', i => { i.experiment.arms.unshift({ key: 'holdout', kind: 'holdout', label: 'Holdout', weight: 0 }) }],
  ['variant-count', i => { i.experiment.arms.push(...Array.from({ length: 3 }, () => ({ ...i.experiment.arms[1]!, weight: 0 }))) }],
  ['invalid-key', i => { i.experiment.arms[0]!.key = 'variantA' }],
  ['duplicate-key', i => { i.experiment.arms.push({ ...i.experiment.arms[1]!, weight: 0 }) }],
  ['no-planned-duration', i => { i.experiment.analysis = {} }],
  ['no-primary-metric', i => { i.experiment.metrics = {} }],
  ['no-reach-per-day', i => { i.experiment.exposurePolicy = 'manual' }],
  ['page-no-targets', i => { i.experiment.kind = 'page' }],
  ['page-in-use', i => { i.experiment.kind = 'page'; i.experiment.arms[0]!.pageTarget = '/shared/'; i.pageTestsInUse = [{ id: 2, arms: [{ ...i.experiment.arms[0]!, pageTarget: '/shared' }] }] }],
  ['page-user-unit', i => { i.experiment.kind = 'page'; i.experiment.unitType = 'user' }],
  ['flag-no-point', i => { i.experiment.kind = 'flag' }],
  ['flag-params-invalid', i => { flag(i); i.experiment.arms[1]!.params = { title: 42 } }],
  ['flag-point-busy', i => { flag(i); i.flagPointBusy = true }],
  ['flag-placement-missing', i => { flag(i); i.flagPlacements = [{ arm: 'control', ok: true }] }],
  ['no-placements', i => { i.placements = [] }],
  ['empty-slot', i => { i.placements![0]!.slots.variantA = 0 }],
  ['layer-unit-mismatch', i => { i.experiment.layer = 3; i.layer = { unitType: 'user', usedSlices: [] } }],
  ['layer-full', i => { i.experiment.layer = 3; i.layer = { unitType: 'visitor', usedSlices: Array.from({ length: 51 }, (_, n) => n) } }],
  ['unknown-metric-source', i => { i.metricSources = [] }],
  ['unit-source-mismatch', i => { i.experiment.unitType = 'user'; i.metricSources![0]!.keyedBy = 'visitor' }],
  ['invalid-targeting-rule', i => { i.attributeKeys = { country: { type: 'string' } }; i.experiment.targeting = [{ attribute: 'country', op: 'eq', value: 42 }] }],
  ['undeclared-targeting-key', i => { i.experiment.targeting = [{ attribute: 'country', op: 'eq', value: 'US' }] }],
  ['block-path-rule', i => { i.experiment.targeting = [{ attribute: 'path', op: 'eq', value: '/home' }] }],
]
describe('checkStart', () => {
  test.each([
    ['stopped', 1, 0, undefined, true],
    ['draft', 0, 0, undefined, false],
    ['draft', 1, 0, undefined, false],
    ['stopped', 0, 0, undefined, false],
    ['stopped', undefined, 0, undefined, false],
    ['stopped', 1, 0, 'placements-failed', false],
    ['stopped', 1, 1, 'forbidden', false],
    ['stopped', 1, 1, undefined, false],
  ] as const)('removed block: status=%s phase=%s placements=%s error=%s', (status, phase, count, placementError, removed) => {
    const input = ready()
    Object.assign(input.experiment, { status, phase })
    input.placements = input.placements!.slice(0, count)
    input.placementError = placementError
    const checks = checkStart(input)
    expect(checks).toContainEqual({ code: 'placement-removed', ok: !removed })
    expect(checks).toContainEqual({ code: 'no-placements', ok: removed || count > 0 && placementError === undefined,
      ...(placementError ? { detail: placementError } : {}) })
  }, 5_000) // Measured max 1.461 ms locally; cap exceeds 3×.
  test.each(cases)('refuses %s', (code, mutate) => {
    const input = ready(); mutate(input)
    expect(checkStart(input)).toContainEqual(expect.objectContaining({ code, ok: false }))
  })
  test.each([undefined, 'control', 'variantB'] as const)('checks block content by version key when the stored slot is %s', slot => {
    const input = ready()
    input.experiment.arms[1]!.slot = slot
    expect(checkStart(input).every(check => check.ok)).toBe(true)
    input.placements![0]!.slots.variantA = 0
    expect(checkStart(input).filter(check => !check.ok)).toEqual([
      { code: 'empty-slot', ok: false, detail: [expect.objectContaining({ missing: ['variantA'] })] },
    ])
  })
  test('all checks pass and remain in fixed order even when many checks fail', () => {
    const input = ready()
    const order = ['invalid-status', ...ARM_CHECK_ORDER, 'no-planned-duration', 'no-primary-metric', 'no-reach-per-day', 'page-no-targets', 'interacting-tests', 'unknown-collection', 'version-same-address', 'page-in-use', 'page-target-unpublished', 'page-targets-unchecked', 'page-user-unit', 'flag-no-point', 'flag-params-invalid', 'flag-point-busy', 'flag-placement-missing', 'no-placements', 'placement-removed', 'placement-unpublished', 'nested-tests', 'duplicate-version-row', 'empty-slot', 'make-content-unsupported', 'layer-unit-mismatch', 'layer-full', 'goal-in-some-versions', 'unknown-metric-source', 'unit-source-mismatch', 'block-path-rule', 'undeclared-targeting-key', 'invalid-targeting-rule']
    expect(checkStart(input)).toEqual(order.map(code => ({ code, ok: true })))
    for (const [, mutate] of cases) {
      const changed = ready(); mutate(changed)
      expect(checkStart(changed).map(check => check.code)).toEqual(order)
    }
  }, 5_000) // Measured 1.873 ms locally; cap exceeds 3×.
  test('block path rules report only offending indexes before other targeting failures', () => {
    const input = ready()
    input.experiment.targeting = [
      { attribute: 'country', op: 'eq', value: 'US' },
      { attribute: 'path', op: 'eq', value: '/private' },
      { attribute: 'path', op: 'in', value: ['/other'] },
    ]
    expect(checkStart(input).filter(check => !check.ok)[0]).toEqual({ code: 'block-path-rule', ok: false, detail: { rules: [1, 2] } })
  })
  test.each(['page', 'flag', 'code', 'block'] as const)('%s permits targeting other than block path rules', kind => {
    const input = ready()
    input.experiment.kind = kind
    input.experiment.targeting = [{ attribute: kind === 'block' ? 'country' : 'path', op: 'eq', value: '/home' }]
    expect(checkStart(input)).toContainEqual({ code: 'block-path-rule', ok: true })
  })
  test('stopped is startable; holdout needs neither page target nor content slot', () => {
    const input = ready(); input.experiment.status = 'stopped'
    input.experiment.arms.push({ key: 'holdout', label: 'Holdout', kind: 'holdout', weight: 0 })
    expect(checkStart(input).every(check => check.ok)).toBe(true)
    input.experiment.kind = 'page'
    input.experiment.arms = input.experiment.arms.map(arm => arm.kind === 'holdout' ? arm : { ...arm, pageTarget: `/${arm.key}` })
    expect(checkStart(input).every(check => check.ok)).toBe(true)
  })
  test.each(['user', 'visitor'] as const)('events sources serve %s experiments', unitType => {
    const input = ready(); input.experiment.unitType = unitType; input.metrics[0]!.source = 'events:signup'
    input.metricSources = []
    expect(checkStart(input).find(check => check.code === 'unknown-metric-source')?.ok).toBe(true)
    expect(checkStart(input).find(check => check.code === 'unit-source-mismatch')?.ok).toBe(true)
  })
  test('checks secondary and guardrail sources, allows linked user sources on visitor experiments', () => {
    const input = ready()
    expect(checkStart(input).every(check => check.ok)).toBe(true)
    input.experiment.unitType = 'user'
    input.metrics.push({ id: 9, source: 'views' }); input.metricSources!.push({ id: 'views', keyedBy: 'visitor' })
    expect(checkStart(input)).toContainEqual(expect.objectContaining({ code: 'unit-source-mismatch', ok: false }))
  })
  test('flag holdout needs no placement; a missing variant still refuses Start', () => {
    const input = ready(); flag(input)
    input.experiment.exposurePolicy = 'manual'
    input.experiment.analysis!.reachPerDay = 100
    input.experiment.arms.forEach(arm => { arm.weight = 45 })
    input.experiment.arms.push({ key: 'holdout', label: 'Holdout', kind: 'holdout', weight: 10 })
    input.flagPlacements = [{ arm: 'control', ok: true }, { arm: 'variantA', ok: true }]
    expect(checkStart(input).every(check => check.ok)).toBe(true)
    input.flagPlacements = [{ arm: 'control', ok: true }]
    expect(checkStart(input)).toContainEqual(expect.objectContaining({ code: 'flag-placement-missing', ok: false }))
  })
  test('counts distinct occupied slices and requires allocation free slices', () => {
    const input = ready(); input.experiment.layer = 1
    input.layer = { unitType: 'visitor', usedSlices: [...Array.from({ length: 50 }, (_, n) => n), 0] }
    expect(checkStart(input).every(check => check.ok)).toBe(true)
  })
  test('hook errors retain detail and failed rows cannot be masked by successful duplicates', () => {
    const input = ready(); flag(input)
    input.flagPlacementError = 'placements-failed'
    expect(checkStart(input)).toContainEqual({ code: 'flag-placement-missing', ok: false, detail: 'placements-failed' })
    delete input.flagPlacementError
    input.flagPlacements = [{ arm: 'control', ok: true }, { arm: 'variantA', ok: true }, { arm: 'variantA', ok: false, detail: 'Missing published content' }]
    expect(checkStart(input).find(check => check.code === 'flag-placement-missing')?.ok).toBe(false)
  })
  test.each([
    [{ type: 'number', min: 1, max: 5 }, 0], [{ type: 'number', min: 1, max: 5 }, 6], [{ type: 'number' }, NaN],
    [{ type: 'checkbox' }, 'true'], [{ type: 'select', options: [{ label: 'Yes', value: 'yes' }] }, 'no'],
    [{ type: 'textarea', required: true }, '   '],
  ])('validates ParamField %j', (field, value) => {
    const input = ready(); flag(input)
    input.flagPoints![0]!.params = { title: { label: 'Title', ...field } as import('../../src/types/contracts.js').ParamField }
    input.experiment.arms[1]!.params = { title: value }
    expect(checkStart(input).find(check => check.code === 'flag-params-invalid')?.ok).toBe(false)
  })
})

test('localized placements warn without refusing Start', () => {
  const input = ready()
  input.placements![0]!.localized = true
  expect(checkStart(input)).toContainEqual({ code: 'make-content-unsupported', ok: true, warning: true, detail: 'Home' })
  expect(checkStart(input).every(check => check.ok)).toBe(true)
})

test('page conflicts contain only distinct normalised shared paths, excluding self; a holdout target counts as the runtime matches it', () => {
  const input = ready()
  input.experiment.kind = 'page'
  input.experiment.arms = [
    { ...input.experiment.arms[0]!, pageTarget: '/Original/' },
    { ...input.experiment.arms[1]!, pageTarget: '/variant///' },
    { key: 'holdout', kind: 'holdout', label: 'Holdout', weight: 0, pageTarget: '/holdout' },
  ]
  input.pageTestsInUse = [
    { id: '1', arms: [{ ...input.experiment.arms[0]!, pageTarget: '/self' }] },
    { id: 2, arms: ['/Original', '/variant/', '/variant', '/unshared', '/holdout'].map(pageTarget => ({ ...input.experiment.arms[0]!, pageTarget })) },
  ]
  expect(checkStart(input)).toContainEqual({ code: 'page-in-use', ok: false, detail: { paths: ['/Original', '/holdout', '/variant'] } })
  input.pageTestsInUse = [{ id: '1', arms: input.experiment.arms }]
  expect(checkStart(input)).toContainEqual({ code: 'page-in-use', ok: true })
  input.pageTestsInUse = [{ id: 2, arms: [{ ...input.experiment.arms[0]!, pageTarget: '/original' }] }]
  expect(checkStart(input)).toContainEqual({ code: 'page-in-use', ok: true }) // Runtime paths are case-sensitive.
})

test('pageTargetPaths covers every path the runtime matches, holdout and empty targets included', async () => {
  const { pageTargetPaths } = await import('../../src/transitions/checkStart.js')
  expect(pageTargetPaths([
    { key: 'control', kind: 'control', weight: 50, pageTarget: '/a/' },
    { key: 'variantA', kind: 'variant', weight: 48, pageTarget: '' },
    { key: 'holdout', kind: 'holdout', weight: 2, pageTarget: '/h' },
    { key: 'variantB', kind: 'variant', weight: 0 },
  ] as never)).toEqual(['/', '/a', '/h'])
})

test('readiness separates different findings and combines matching identical warnings', () => {
  const input = ready(), base = input.placements![0]!
  input.placements = [
    { ...base, locale: 'en', allLocales: true, identicalSlots: ['variantA'], slots: { ...base.slots, control: 0 } },
    { ...base, locale: 'fr', allLocales: true, identicalSlots: ['variantA'], slots: { ...base.slots, variantA: 0 } },
  ]
  const checks = checkStart(input)
  expect(checks.find(c => c.code === 'empty-slot')?.detail).toEqual([
    { collection: 'pages', id: 1, title: 'Home · Languages: en', locales: ['en'], localeCodes: ['en'], slots: input.placements[0]!.slots, missing: ['control'] },
    { collection: 'pages', id: 1, title: 'Home · Languages: fr', locales: ['fr'], localeCodes: ['fr'], slots: input.placements[1]!.slots, missing: ['variantA'] },
  ])
  expect(checks.filter(c => c.code === 'version-identical').map(c => c.detail)).toEqual([
    { collection: 'pages', id: 1, title: 'Home · All languages', allLocales: true, arm: 'variantA' },
  ])
})

test.each(['version-identical', 'duplicate-version-row', 'placement-unpublished', 'empty-slot'] as const)('%s groups the same finding across all or some languages', code => {
  const input = ready(), base = input.placements![0]!
  input.placementLocaleCodes = ['en', 'fr', 'de']
  input.placements = ['English', 'French', 'German'].map((label, index) => ({ ...base, locale: ['en', 'fr', 'de'][index], localeLabel: label, allLocales: true,
    published: code !== 'placement-unpublished', identicalSlots: code === 'version-identical' ? ['variantA'] : [], duplicateRows: code === 'duplicate-version-row',
    slots: { ...base.slots, variantA: code === 'empty-slot' ? 0 : 1 } }))
  const details = () => checkStart(input).filter(check => check.code === code && (!check.ok || check.warning)).flatMap(check => Array.isArray(check.detail) ? check.detail : [check.detail])
  expect(details()).toEqual([expect.objectContaining({ title: 'Home · All languages' })])
  const german = input.placements[2]!
  german.identicalSlots = []; german.duplicateRows = false; german.published = true; german.slots = { ...base.slots }
  if (code === 'placement-unpublished') input.placements.pop() // No published counterpart: metadata still names every configured language.
  expect(details()).toEqual([expect.objectContaining({ title: 'Home · Languages: English, French' })])
  input.placements[1]!.title = 'Accueil'
  expect(details()).toEqual([expect.objectContaining({ title: 'Home · Languages: English, French' })]) // Translated titles do not split an identical finding.
  Object.assign(input, { placementLocale: 'fr', placementDefaultLocale: 'en' })
  expect(details()).toEqual([expect.objectContaining({ title: 'Accueil · Languages: English, French' })])
  Object.assign(input, { placementLocale: 'de' })
  expect(details()).toEqual([expect.objectContaining({ title: 'Home · Languages: English, French' })])
  input.placements.reverse()
  expect(details()).toEqual([expect.objectContaining({ title: 'Home · Languages: French, English' })])
})

test('readiness groups localized findings at their first scan occurrence among plain collections', () => {
  const input = ready(), base = input.placements![0]!
  input.placementLocaleCodes = ['en', 'fr']
  input.placements = [
    { ...base, locale: 'en', localeLabel: 'English', duplicateRows: true },
    { ...base, collection: 'plain', id: 2, title: 'Plain', duplicateRows: true },
    { ...base, locale: 'fr', localeLabel: 'French', title: 'Accueil', duplicateRows: true },
    { ...base, collection: 'plain', id: 3, title: 'Last', duplicateRows: true },
  ]
  expect(checkStart(input).find(check => check.code === 'duplicate-version-row')?.detail).toEqual([
    { collection: 'pages', id: 1, title: 'Home · All languages', allLocales: true },
    { collection: 'plain', id: 2, title: 'Plain' },
    { collection: 'plain', id: 3, title: 'Last' },
  ])
})

test('empty content groups the same missing version despite differing nonempty content counts', () => {
  const input = ready(), base = input.placements![0]!
  input.placementLocaleCodes = ['en', 'fr', 'de']
  input.placements = [
    { ...base, locale: 'en', localeLabel: 'English', slots: { ...base.slots, control: 3, variantA: 0 } },
    { ...base, locale: 'fr', localeLabel: 'French', slots: { ...base.slots, variantA: 0 } },
    { ...base, locale: 'de', localeLabel: 'German', slots: { ...base.slots, control: 0 } },
  ]
  expect(checkStart(input).find(check => check.code === 'empty-slot')?.detail).toEqual([
    expect.objectContaining({ title: 'Home · Languages: English, French', locales: ['English', 'French'] }),
    expect.objectContaining({ title: 'Home · Languages: German', locales: ['German'] }),
  ])
})

test('identical warnings keep different affected versions in separate language groups', () => {
  const input = ready(), base = input.placements![0]!
  input.experiment.arms.push({ key: 'variantB', label: 'Variant B', kind: 'variant', weight: 0, slot: 'variantB' })
  input.placementLocaleCodes = ['en', 'fr', 'de']
  input.placements = ['English', 'French', 'German'].map((label, index) => ({ ...base,
    locale: ['en', 'fr', 'de'][index], localeLabel: label, identicalSlots: [index === 2 ? 'variantB' : 'variantA'],
  }))
  expect(checkStart(input).filter(check => check.code === 'version-identical').map(check => check.detail)).toEqual([
    expect.objectContaining({ arm: 'variantA', title: 'Home · Languages: English, French' }),
    expect.objectContaining({ arm: 'variantB', title: 'Home · Languages: German' }),
  ])
})


test('nested pairs dedupe per page and combine only their affected languages', () => {
  const input = ready(), base = input.placements![0]!
  input.placementLocaleCodes = ['en', 'fr']; input.placementLocale = 'fr'
  const pair = { outer: 'Outer', inner: 'Inner' }
  input.placements = [
    ...['en', 'fr'].flatMap(locale => [0, 1].map(() => ({ ...base, locale, localeLabel: locale === 'en' ? 'English' : 'French',
      title: locale === 'fr' ? 'Accueil' : 'Home', nestedTests: [pair, pair] }))),
    { ...base, id: 2, title: 'About', locale: 'fr', localeLabel: 'French', nestedTests: [pair] },
  ]
  expect(checkStart(input).find(check => check.code === 'nested-tests')).toEqual({ code: 'nested-tests', ok: false, detail: [
    { collection: 'pages', id: 1, title: 'Accueil · All languages', allLocales: true, ...pair },
    { collection: 'pages', id: 2, title: 'About · Languages: French', locales: ['French'], ...pair },
  ] })
  input.placements = [base, base].map(placement => ({ ...placement, nestedTests: [pair, pair] }))
  expect(checkStart(input).find(check => check.code === 'nested-tests')?.detail).toEqual([{ collection: 'pages', id: 1, title: 'Home', ...pair }])
})

test('nested pairs with equal names retain distinct slug identities', () => {
  const input = ready(), base = input.placements![0]!
  const pairs = ['one', 'two'].map(slug => ({ outer: 'Same outer name', inner: 'Same inner name', outerSlug: `outer-${slug}`, innerSlug: `inner-${slug}` }))
  input.placements = [{ ...base, nestedTests: pairs }]
  expect(checkStart(input).find(check => check.code === 'nested-tests')?.detail).toEqual(pairs.map(pair => ({ collection: 'pages', id: 1, title: 'Home', ...pair })))
})

test('cohort readiness reports invalid source, disabled lookup, open negative goal and a cycle', () => {
  const input = ready()
  const goal = { metricId: '2', completed: false }
  input.experiment.targeting = [{ kind: 'cohort', experiment: '7', phase: 'latest', arms: ['variantA'], goal, include: true }]
  const failures = () => checkStart(input).filter(row => !row.ok)
  expect(failures()).toContainEqual({ code: 'cohort-lookup-missing', ok: false })
  input.cohortFacts = { proxyLookup: true, now: new Date('2026-12-01T12:00:00Z'), cutoff: new Date('2026-11-01'), rules: new Map() }
  expect(failures()).toEqual([{ code: 'cohort-source-invalid', ok: false, detail: { rule: 0, reason: 'source' } }])
  const phase: import('../../src/db/snapshots.js').ResultsPhase = { experiment: 7, phase: 2, phaseKind: 'test',
    startedAt: '2026-11-29T00:00:00Z', endedAt: '2026-12-01T00:00:00Z', seed: 'source|', arms: defaultArms('code'), allocation: 100,
    metricDefinitions: [{ metricId: 2, name: 'Signup', kind: 'binomial', role: 'primary', source: 'events:signup',
      direction: 'increase', attributionWindowHours: 168, minSampleSize: 100 }],
    analysis: { method: 'sequential', cuped: 'off', minExposuresPerArm: 100, plannedDurationDays: 14 } }
  input.cohortFacts.rules.set(0, { source: { phase, unitType: 'visitor' }, cycle: true, hasExposure: true })
  expect(failures().map(row => row.code)).toEqual(['cohort-cycle', 'cohort-source-open'])
  input.cohortFacts.now = new Date('2026-12-02T00:00:00Z')
  input.cohortFacts.rules.get(0)!.cycle = false
  expect(failures()).toEqual([])
})
