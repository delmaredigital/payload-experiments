import { READINESS_COPY } from './readiness.js'

export const SURFACE_COPY = {
  title: 'Tests', test: 'Test', resultsTitle: 'Results', newTest: 'New test', goals: 'Goals', search: 'Search tests',
  navAllTests: 'All tests', navGoals: 'Goals',
  dashShowTests: 'Show all tests', dashShowGoals: 'Show all goals',
  backToAdmin: 'Back to admin',
  notInstalled: "The Tests screen isn't installed yet. Run `payload generate:importmap` and reload.",
  noAccess: "You don't have access to tests.",
  loading: 'Loading tests…', loadError: 'Tests could not be loaded. Please try again.',
  summaryError: 'Some test summaries could not be loaded. Please try again.', retry: 'Try again',
  empty: 'Create a test to learn what works.',
  clear: 'Clear',
  groups: { attention: READINESS_COPY.needsAttention, running: 'Running', scheduled: 'Scheduled', paused: 'Paused', ready: 'Ready to start', draft: 'Draft', stopped: 'Stopped', decided: 'Decided', archived: 'Archived' },
  kinds: { block: 'Page block', flag: 'Setting', code: 'Setting', page: 'Whole page' },
  ready: 'Ready to start', readyAgain: 'Ready to start a new round', next: 'Review setup',
  continue: 'Continue setup', results: 'View results', open: 'Open',
  health: { red: READINESS_COPY.needsAttention, amber: READINESS_COPY.needsAttention, green: 'On track' },
  backToSetup: 'Back to setup',
} as const

export function runningLine(days: string, planned: string, people: string) {
  return `Day ${days} of ${planned} · ${people} people so far`
}
export function decidedLine(date: string, winner: string) { return `Decided ${date}: ${winner}` }
export function noMatchesLine(query: string) { return `No tests match "${query}".` }
