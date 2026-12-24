import { resolveExperimentBlocks } from '../../../src/server/resolveExperimentBlocks.js'
import type { Assignments } from '../../../src/types/assignments.js'
import { comparableContent } from '../../../src/transitions/pageVersions.js'
import type { ClientConfig } from 'payload'
import { expect, test } from 'vitest'
import { blockChoices, statusSentence, slotLabel, canUnwrapOriginal } from '../../../src/admin/blocks/model.js'
import { BLOCK_COPY, blockDeleteConfirmation, blockFinishedCopy, blockTestName, blockUnwrapConfirmation } from '../../../src/admin/copy/blocks.js'
import { adaptClientBlocksField } from '../../../src/admin/blocks/formApi.js'
import { copyOriginalIntoVersion, unwrapExperimentBlock, wrapExperimentBlock } from '../../../src/blocks/formState.js'
import type { BlockStatus, LiveBlockStatus } from '../../../src/admin/blocks/model.js'
import { clientField, config, field, original } from './fixtures.js'
const live: LiveBlockStatus = { name: 'Hero test', kind: 'block', status: 'draft', arms: [{ key: 'control', label: 'Original' }, { key: 'variantA', label: 'New hero' }], rollout: false }
test('picker labels position, excludes wrappers, and name excludes position', () => {
  const choices = blockChoices([wrapExperimentBlock(original, 'test', field), original, { blockType: 'plain' }], field, 'xpExperiment')
  expect(choices.map(choice => choice.option)).toEqual(['Hero (block 2)', 'plain (block 3)'])
  expect(blockTestName('About us', choices[0]!.label)).toBe('About us: Hero')
  expect(BLOCK_COPY.empty).toBe('There are no saved blocks to test yet.')
})
test.each([
  [{ ...live }, 'This block is being tested in the draft test Hero test. Visitors see the Original until it starts.'],
  [{ ...live, status: 'running' }, "Running: visitors see different versions. Edit a version's tab to change it; the change is noted on the results."],
  [{ ...live, status: 'stopped' }, 'Stopped: visitors see the Original.'],
  [{ ...live, status: 'decided', winnerArm: 'variantA' }, 'Decided: visitors see New hero.'],
  [{ ...live, status: 'decided', winnerArm: 'variantA', rollout: true }, 'Decided: visitors see New hero; a holdout still sees the Original.'],
  [{ ...live, status: 'archived', winnerArm: 'control' }, 'Archived: the Original won. This block shows Original. Use Unwrap to keep its content without the Test block. View the results on the test.'],
  [{ ...live, status: 'archived', winnerArm: 'variantA' }, 'Archived: this block keeps serving New hero, with the Original as a fallback if it is empty. View the results on the test.'],
  [{ ...live, status: 'archived', winnerArm: 'variantA', discarded: true }, 'Winner discarded: this block shows the Original. Use Unwrap to replace it with the content of the Original.'],
  [{ ...live, status: 'archived' }, 'Archived without a winner: this block shows the Original. Use Unwrap to replace it with the content of the Original.'],
  [{ missing: true }, "This block's test was deleted; the page shows the Original."],
  [{ deleted: true }, "This block's test was deleted; the page shows the Original."],
] as Array<[BlockStatus, string]>)('status %j uses authored sentence', (status, sentence) => expect(statusSentence(status)).toBe(sentence))
test.each([
  { status: 'draft' },
  { status: 'decided', winnerArm: 'variantA', rollout: true },
  { status: 'archived', winnerArm: 'variantA' },
  { status: 'archived', winnerArm: 'control' },
] satisfies Array<Partial<LiveBlockStatus>>)('status %j names the saved control', changes => {
  const message = statusSentence({ ...live, ...changes, arms: [{ key: 'control', label: 'Control' }, live.arms[1]!] })
  expect(message).toContain('Control')
  expect(message).not.toContain('Original')
})
test.each([
  [{ status: 'stopped' }, 'Stopped: visitors see Old hero.'],
  [{ status: 'archived', winnerArm: 'variantA', discarded: true }, 'Winner discarded: this block shows Old hero. Use Unwrap to replace it with the content of Old hero.'],
  [{ status: 'archived' }, 'Archived without a winner: this block shows Old hero. Use Unwrap to replace it with the content of Old hero.'],
] as const)('status %j uses the full sentence for a custom control label', (changes, expected) => {
  expect(statusSentence({ ...live, ...changes, arms: [{ key: 'control', label: 'Old hero' }, live.arms[1]!] })).toBe(expected)
})
test('block confirmations and empty-winner fallback retain the default and accept a saved label', () => {
  for (const [message, fallback] of [
    [blockDeleteConfirmation('Hero test', 'Control'), blockDeleteConfirmation('Hero test')],
    [blockUnwrapConfirmation('Hero test', 'Control'), blockUnwrapConfirmation('Hero test')],
    [blockFinishedCopy('New hero', false, true, 'Control').before, blockFinishedCopy('New hero', false, true).before],
  ] as const) {
    expect(fallback).toContain('Original')
    expect(message).toContain('Control')
    expect(message).not.toContain('Original')
  }
})
test('labels use test labels then slot vocabulary', () => {
  expect(slotLabel('variantA', live)).toBe('New hero')
  expect(slotLabel('variantB', live)).toBe('Variant B')
  expect(slotLabel('control', null)).toBe('Original')
})
test('client adapter traverses nested arrays/blocks and resolves global references inside slots', () => {
  const globals = [clientField.blocks[0]!]
  const referenced = { ...clientField, blocks: ['hero', ...clientField.blocks.slice(1)] }
  const adapted = adaptClientBlocksField(referenced, { blocks: globals as unknown as ClientConfig['blocks'] })
  const wrapped = wrapExperimentBlock(original, 'test', adapted)
  for (const row of [wrapped.slots[1]!.blocks[0]!, unwrapExperimentBlock(wrapped, adapted)[0]!, copyOriginalIntoVersion(wrapped, 'variantA', adapted).slots[1]!.blocks[0]!]) {
    expect(row.id).not.toBe(original.id)
    expect((row.items as any)[0].id).not.toBe('nested-array')
    expect((row.children as any)[0].id).not.toBe('nested-block')
  }
  expect(original.id).toBe('hero-id')
})

test('client adapter resolves recursive v4 block references without recursing past saved rows', () => {
  const recursive = { slug: 'nested', fields: [{ name: 'children', type: 'blocks', blocks: ['nested'] }] }
  const adapted = adaptClientBlocksField({ ...clientField, blocks: ['nested'] }, { blocks: [recursive] as ClientConfig['blocks'] })
  const original = { id: 'outer', blockType: 'nested', children: [{ id: 'inner', blockType: 'nested' }] }
  const copy = wrapExperimentBlock(original, 'test', adapted).slots[1]!.blocks[0]!
  expect(copy.id).not.toBe('outer')
  expect(copy.children).toEqual([{ id: expect.not.stringMatching(/^inner$/), blockType: 'nested' }])
})

test.each([
  ['control', false, false, true], ['variantA', false, false, false], ['variantA', false, true, true],
  ['variantA', true, false, true], [undefined, false, false, true],
] as const)('archived Original unwrap matches visitor content: winner=%s discarded=%s empty=%s', (winnerArm, discarded, empty, offered) => {
  const status: LiveBlockStatus = { ...live, status: 'archived', winnerArm, discarded }
  const wrapped = wrapExperimentBlock(original, 'hero', field)
  wrapped.slots[1]!.blocks = empty ? [] : [{ ...original, items: [{ text: 'Different winner' }] }]
  const a = { bySlug: {}, archivedWinners: winnerArm && !discarded ? { hero: winnerArm } : {}, method: 'GET' } as Assignments
  const served = resolveExperimentBlocks([wrapped], a).blocks.map(({ xpGroup, ...block }) => block)
  const unwrapped = unwrapExperimentBlock(wrapped, field)
  expect(canUnwrapOriginal(status, wrapped)).toBe(offered)
  if (offered) expect(comparableContent(unwrapped)).toEqual(comparableContent(served))
  else expect(comparableContent(unwrapped)).not.toEqual(comparableContent(served))
})
