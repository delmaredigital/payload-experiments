import { readFileSync, readdirSync } from 'node:fs'
import { expect, test } from 'vitest'
import { parse } from 'yaml'

type Step = {
  uses?: string
  run?: string
  with?: Record<string, unknown>
}

type Workflow = {
  permissions?: Record<string, string> | string
  jobs: Record<string, {
    permissions?: Record<string, string> | string
    uses?: string
    steps?: Step[]
  }>
}

const workflowsDirectory = new URL('../../../../.github/workflows/', import.meta.url)
const workflows = readdirSync(workflowsDirectory)
  .filter(file => /\.ya?ml$/.test(file))
  .map(file => ({
    file,
    workflow: parse(readFileSync(new URL(file, workflowsDirectory), 'utf8')) as Workflow,
  }))

test('discovers workflow files', () => {
  expect(workflows.length).toBeGreaterThan(0)
})

test.each(workflows)('$file pins every external action and reusable workflow to a commit sha', ({ workflow }) => {
  const references = Object.values(workflow.jobs).flatMap(job => [
    ...(job.uses ? [job.uses] : []),
    ...(job.steps ?? []).flatMap(step => step.uses ? [step.uses] : []),
  ])
  const external = references.filter(reference => !reference.startsWith('./'))
  expect(external.filter(reference => !/@[0-9a-f]{40}$/.test(reference))).toEqual([])
})

test('an action pinned in several workflows uses one commit everywhere', () => {
  const shas = new Map<string, Set<string>>()
  for (const { workflow } of workflows) {
    for (const job of Object.values(workflow.jobs)) {
      for (const reference of [job.uses, ...(job.steps ?? []).map(step => step.uses)]) {
        if (!reference || reference.startsWith('./')) continue
        const [action, sha] = reference.split('@') as [string, string]
        shas.set(action, (shas.get(action) ?? new Set()).add(sha))
      }
    }
  }
  expect([...shas].filter(([, pins]) => pins.size > 1).map(([action]) => action)).toEqual([])
})

test.each(workflows)('$file grants no workflow-wide write permissions', ({ file, workflow }) => {
  // Publish must have no workflow-level grant for its reusable CI call to inherit.
  expect(workflow.permissions).toEqual(file === 'publish.yml' ? undefined : { contents: 'read' })
})

test.each(workflows)('$file declares only the required permissions on every job', ({ file, workflow }) => {
  expect(Object.keys(workflow.jobs).length).toBeGreaterThan(0)
  for (const [name, job] of Object.entries(workflow.jobs)) {
    let expected: Record<string, string> = { contents: 'read' }
    if (file === 'publish.yml' && name === 'publish') {
      expected = { 'id-token': 'write' } // npm trusted publishing
    } else if (file === 'publish.yml' && name === 'release') {
      expected = { contents: 'write' } // gh release create
    } else if (file === 'gbstats-parity.yml' && name === 'drift') {
      expected.issues = 'write' // gh issue create
    }
    // An explicit map also rejects omitted permissions and write-all shorthand.
    expect(job.permissions, `${file}: ${name}`).toEqual(expected)
  }
})

test.each(workflows)('$file disables persisted credentials on every checkout', ({ file, workflow }) => {
  for (const [name, job] of Object.entries(workflow.jobs)) {
    for (const step of job.steps ?? []) {
      if (step.uses?.startsWith('actions/checkout@')) {
        expect(step.with?.['persist-credentials'], `${file}: ${name}`).toBe(false)
      }
    }
  }
})

test('the jobs that can publish run no repository or dependency code', () => {
  const { jobs } = workflows.find(({ file }) => file === 'publish.yml')!.workflow
  const privileged = Object.values(jobs).filter(job => Object.values(job.permissions ?? {}).includes('write'))
  expect(privileged).toHaveLength(2)
  for (const step of privileged.flatMap(job => job.steps ?? [])) {
    expect(step.uses ?? '').not.toMatch(/checkout|pnpm/)
    expect(step.run ?? '').not.toMatch(/pnpm |npm (ci|install|run)|scripts\//)
    if (step.run?.startsWith('npm publish')) expect(step.run).toContain('--ignore-scripts')
  }
})

test('a release restores no shared cache', () => {
  const { jobs } = workflows.find(({ file }) => file === 'publish.yml')!.workflow
  const setups = Object.values(jobs).flatMap(job => job.steps ?? []).filter(step => step.uses?.startsWith('actions/setup-node@'))
  expect(setups).toHaveLength(2)
  for (const step of setups) {
    expect(step.with?.cache).toBeUndefined()
    expect(step.with?.['package-manager-cache']).toBe(false)
  }
})
