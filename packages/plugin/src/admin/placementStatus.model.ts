import { controlVersionName } from '../labels/arms.js'
import type { PageTestStatus } from '../types/endpoints.js'
import { pausedPageStatus } from './copy/status.js'

export function pageStatusCopy(test: PageTestStatus): string | null {
  if (test.pagesReleased) return null
  const winner = `${test.winnerLabel ?? 'the winner'}${test.winnerTitle ? ` (${test.winnerTitle})` : ''}`
  switch (test.status) {
    case 'draft': return `This page is ${test.armLabel} in the draft test ${test.name}.`
    case 'stopped': {
      const control = controlVersionName(test.controlLabel)
      const visitors = test.role === 'original' ? 'Visitors see this page.' : !test.originalPath ? `Visitors see ${control}.`
        : `Visitors to ${test.originalPath === '/' ? 'the homepage (/)' : test.originalPath} see ${control}.`
      return `This page is ${test.armLabel} in the stopped test ${test.name}. ${visitors}`
    }
    case 'paused': return pausedPageStatus(test.armLabel, test.name)
    case 'running': return `This page is the ${test.armLabel} of a running test: ${test.name}.`
    case 'decided': return `This page is ${test.armLabel} of a decided test; ${test.rollout ? `most visitors see ${winner}; a holdout still sees ${controlVersionName(test.controlLabel ?? (test.role === 'original' ? test.armLabel : undefined))}` : `visitors see ${winner}`}.`
    case 'archived': return test.winner
      ? `This page is also shown at the other versions' addresses because test ${test.name} made it the winner. Use "Release pages" on the test to free it.`
      : test.role === 'original'
        ? `This page's address now shows the winner of test ${test.name}. Use "Release pages" on the test to free it.`
        : `This page's address now shows ${winner}. Use "Release pages" on the test to show this page again.`
  }
}
