import type { Arm, DocId, ExperimentKind, Status, UnitType } from '../../types/contracts.js'
import { formatAdminURL } from 'payload/shared'
import type { PauseAttribution, SummaryResponse } from '../../types/endpoints.js'
import type { DateFormatter } from '../../testSurface/format/date.js'
import { roundProgress } from '../../testSurface/format/roundProgress.js'
import { scheduleStatus } from '../../testSurface/format/scheduleStatus.js'
import type { TestDocument } from '../../testSurface/surface/testDocument.model.js'
import { armLabel, displayStatus } from '../../testSurface/labels.js'
import { statusPill } from '../status.model.js'
import { decidedLine, runningLine, SURFACE_COPY } from '../../testSurface/copy/surface.js'
import { asymmetricGoalsCopy, nextCopy, READINESS_COPY } from '../../testSurface/copy/readiness.js'
import { READINESS } from '../../testSurface/surface/readiness/readiness.model.js'
import type { ReadinessContext } from '../../testSurface/surface/readiness/readiness.model.js'
import { sanitizeReadinessDetail } from '../../sanitizeReadinessDetail.js'
import { type ActionDecision } from '../../testSurface/actions/actions.model.js'
import { SCHEDULE_COPY } from '../../testSurface/copy/schedule.js'

const PAUSED_PREFIX = `${SCHEDULE_COPY.paused('')} · `

export interface HomeTest extends Pick<TestDocument, 'schedule' | 'pausedAt' | 'pauseReason'> {
  id: DocId; name: string; kind: ExperimentKind; status: Status; unitType: UnitType
  startedAt?: string | null
  updatedAt?: string | null
  flagPoint?: string | null
  analysis?: { plannedDurationDays?: number | null } | null
  arms?: Arm[] | null
  phase?: number
  allocation?: number
  decidedAt?: string | null
  decision?: ActionDecision | null
}
type Summary = SummaryResponse[DocId] | undefined
export type Health = 'red' | 'amber' | 'green'
export function healthDot(test: HomeTest, summary: Summary): Health | undefined {
  const code = summary?.verdict?.code
  if (summary?.health?.some(item => item.code === 'version-page-unavailable') || code === 'data-problem' || code === 'guardrail-failing') return 'red'
  if (summary?.health?.some(item => item.code !== 'schedule-population') || code === 'unavailable' || code === 'collecting' && test.analysis?.plannedDurationDays != null
    && summary!.days > test.analysis.plannedDurationDays) return 'amber'
  return code ? 'green' : undefined
}
export function groupTests(tests: readonly HomeTest[], summaries: SummaryResponse, search = '', now = Date.now()) {
  const groups = new Map(Object.entries(SURFACE_COPY.groups).map(([key, label]) => [key, { key, label, tests: [] as HomeTest[] }]))
  const query = search.trim().toLocaleLowerCase('en-US')
  for (const test of tests) {
    if (!test.name.toLocaleLowerCase('en-US').includes(query)) continue
    const summary = summaries[test.id]
    const health = healthDot(test, summary)
    const status = displayStatus(test, now)
    const group = status === 'running' && (health === 'red' || health === 'amber') ? 'attention'
      : status === 'draft' && summary?.ready === true ? 'ready' : status
    ;(groups.get(group) ?? groups.get('draft')!).tests.push(test)
  }
  return [...groups.values()]
}
const number = (value: number | null | undefined) => value != null && Number.isFinite(value)
  ? new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 }).format(value) : '—'
export function homeCard(test: HomeTest, summary: Summary, adminRoute: string, {
  formatDate, now, flagPoints, goalNames = {}, canReadResults = true, timeZone, pauseAttribution,
}: {
  formatDate: DateFormatter; now: number; timeZone?: string; flagPoints?: ReadinessContext['flagPoints']
  goalNames?: Readonly<Record<string, string>>; canReadResults?: boolean
  pauseAttribution?: PauseAttribution
}) {
  const results = canReadResults && test.status !== 'draft' && displayStatus(test, now) !== 'scheduled'
  const href = formatAdminURL({ adminRoute, path: `/experiments/${encodeURIComponent(test.id)}${results ? '/results' : ''}` })
  let line: string = summary?.ready === true ? test.status === 'stopped' ? SURFACE_COPY.readyAgain : '' : nextCopy(SURFACE_COPY.next)
  const next = summary?.next
  if ((test.status === 'draft' || test.status === 'stopped') && summary?.ready !== true && next && Object.hasOwn(READINESS, next.code)) {
    // Keep unexpected text out of authored copy, including responses from older servers.
    const detail = sanitizeReadinessDetail(next.code, next.detail)
    const first = Array.isArray(detail) ? detail[0] as { metricId?: string | number } | undefined : undefined
    const sentence = next.code === 'goal-in-some-versions'
      ? asymmetricGoalsCopy({ name: first?.metricId == null ? undefined : goalNames[String(first.metricId)] })
      : READINESS[next.code].next(detail, { ...test, arms: test.arms ?? [], flagPoints })
    if (sentence) line = nextCopy(next.code === 'page-no-targets' ? READINESS_COPY.choosePages : sentence)
  }
  const timing = summary?.timing?.phase === test.phase ? summary?.timing : undefined
  const schedule = scheduleStatus(test, now, timing, timeZone, pauseAttribution)
  if (schedule.status === 'running') {
    const progress = roundProgress(test.startedAt, test.analysis?.plannedDurationDays, now, summary?.days ?? 0,
      timing)
    line = runningLine(number(progress.day), number(progress.plannedDays), number(summary?.exposures))
  }
  if (schedule.status === 'scheduled' || schedule.status === 'paused') line = schedule.line!
  if (test.status === 'decided') {
    const winner = test.decision?.winnerArm
    const winnerLabel = test.arms?.find(arm => arm.key === winner)?.label?.trim()
    line = decidedLine(formatDate(test.decidedAt),
      winner ? winnerLabel || armLabel(winner) : '—')
  }
  // The group heading already names the status; keep only what it does not say.
  if (test.status === 'archived' || line === SCHEDULE_COPY.paused('')) line = ''
  else if (schedule.status === 'paused' && line.startsWith(PAUSED_PREFIX)) line = line.slice(PAUSED_PREFIX.length)
  const pill = statusPill(test, now)
  return {
    kind: SURFACE_COPY.kinds[test.kind], pill: { ...pill, tooltip: schedule.status === 'paused' ? line : pill.tooltip }, status: schedule.status, line,
    scheduleLine: schedule.status === 'running' ? schedule.line : undefined,
    health: healthDot(test, summary), href,
    action: results ? SURFACE_COPY.results : test.status !== 'draft' || summary?.ready === true ? SURFACE_COPY.open : SURFACE_COPY.continue,
  }
}
