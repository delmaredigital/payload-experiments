import type { ExperimentKind, Status } from '../../types/contracts.js'
import type { ArchiveBody, ContentReport } from '../../types/endpoints.js'
import { contentDone } from '../../contentDone.js'
import { armLabel, displayStatus } from '../labels.js'
import { ACTIONS_COPY as C, actionTitle, archiveCopy, discardCopy, hardCodedLabel, makeContentCopy, releaseCopy, scheduleStartCopy, stopCopy } from '../copy/actions.js'
import { REVIEW_COPY } from '../copy/review.js'
import { READINESS_COPY } from '../copy/readiness.js'
import { DELETE_TEST } from '../copy/testPage.js'
import { RESULTS_COPY } from '../copy/results.js'
import { canReleasePages, type PageReleaseDecision } from '../results/releasePages.model.js'
import { isValidTimeZone } from '../../schedule/activeTime.js'
import type { ScheduleWindow } from '../../schedule/types.js'
import { COHORT_COPY, COHORT_EDITOR } from '../copy/cohorts.js'
import { scheduleDate } from '../copy/schedule.js'

export type ActionGroup = { key: string; label?: string; kind?: string }
export type { ContentReport } from '../../types/endpoints.js'
export type ActionDecision = PageReleaseDecision & { holdoutReleasedAt?: string | null; contentReport?: ContentReport | null }
export type ActionId = 'build-cohorts' | 'start' | 'stop' | 'pause' | 'resume' | 'reschedule' | 'cancel-schedule' | 'decide' | 'release-holdout' | 'make-content' | 'after-content' | 'archive' | 'discard' | 'hard-coded' | 'allocate' | 'add-metric' | 'delete' | 'release-pages'
const destructiveActions = new Set<ActionId>([
  'stop', 'cancel-schedule', 'decide', 'release-holdout', 'make-content', 'after-content', 'archive', 'discard', 'hard-coded', 'delete', 'release-pages',
])

// Use destructive confirmation styling when an action permanently ends a round, ships or releases content, archives, or deletes.
export function isDestructiveAction(id: ActionId) {
  return destructiveActions.has(id)
}

export type ExperimentAction = {
  id: ActionId; label: string; tone: 'primary' | 'secondary' | 'danger'
  confirm: { title: string; body: string; label?: string; phrase?: { action: 'discard' | 'hard-coded' } }
  archive?: ArchiveBody
  hint?: string
  unavailable?: string
}

export const buildAudienceAction: ExperimentAction = {
  id: 'build-cohorts', label: COHORT_EDITOR.build, tone: 'secondary',
  confirm: { title: COHORT_EDITOR.build, body: COHORT_COPY.timeout },
}

export function actionGroupLabel(key: string, storedLabel?: string): string {
  return storedLabel?.trim() || armLabel(key)
}

export function canDeleteTest(status: string) {
  return status === 'draft' || status === 'archived'
}

export function availableActions({ name, status, kind, arms = [], allocation, decision, startedAt, schedule, timeZone, now = Date.now(), canManage, canReadResults = canManage }: {
  name?: string; status: Status; kind: ExperimentKind; arms?: readonly ActionGroup[] | null; allocation?: number; decision?: ActionDecision | null
  startedAt?: string | null; schedule?: { startAt?: string | null; endAt?: string | null; timeZone?: string | null; windows?: ScheduleWindow[] | null } | null; now?: number
  canManage: boolean; canReadResults?: boolean; timeZone?: string
}): ExperimentAction[] {
  if (!canManage) return []
  const action = (id: ActionId, label: string, body: string, tone: ExperimentAction['tone'] = 'secondary', archive?: ArchiveBody,
    phrase?: 'discard' | 'hard-coded'): ExperimentAction => {
    const confirmLabel = id === 'hard-coded' ? C.confirmPermanentWinner : label
    const titleKey = id === 'start' && label === C.restart ? 'restart' : id
    const titleLead = Object.hasOwn(C.titleLead, titleKey) ? C.titleLead[titleKey as keyof typeof C.titleLead] : confirmLabel
    return { id, label, tone,
      confirm: { title: name ? actionTitle(titleLead, name) : confirmLabel, label: confirmLabel, body, ...(phrase ? { phrase: { action: phrase } } : {}) },
      ...(archive ? { archive } : {}),
    }
  }
  const scheduledStart = Date.parse(schedule?.startAt ?? '')
  const zone = schedule?.timeZone || timeZone
  const startTone = status === 'stopped' && canReadResults ? 'secondary' : 'primary'
  const start = scheduledStart > now ? action('start', C.schedule, scheduleStartCopy(scheduleDate(new Date(scheduledStart),
    zone && isValidTimeZone(zone) ? zone : 'UTC', 'day', new Date(now)), Boolean(schedule?.windows?.length)), startTone) : action('start', status === 'stopped' ? C.restart : C.start,
    status === 'stopped' ? C.restartBody : C.startBody, startTone)
  const control = actionGroupLabel('control', arms?.find(group => group.kind === 'control' || group.key === 'control')?.label)
  const decide = canReadResults ? [action('decide', C.decide, C.decideBody, status === 'paused' ? 'secondary' : 'primary')] : []
  const remove = action('delete', DELETE_TEST.action, DELETE_TEST.consequences, 'danger')
  if (canDeleteTest(status)) return status === 'draft' ? [start, remove] : [
    ...(canReleasePages({ status, kind, decision }) ? [action('release-pages', RESULTS_COPY.releasePages, RESULTS_COPY.releasePagesBody)] : []), remove,
  ]
  if (displayStatus({ status, startedAt }, now) === 'scheduled') return [action('cancel-schedule', C.cancelSchedule, C.cancelScheduleBody, 'danger')]
  const reschedule = schedule?.startAt || schedule?.endAt || schedule?.windows?.length ? [action('reschedule', C.reschedule, C.rescheduleBody)] : []
  if (status === 'paused') return [action('resume', C.resume, C.resumeBody, 'primary'), ...decide,
    action('add-metric', READINESS_COPY.addGoal, ''), ...reschedule, action('stop', C.stop, stopCopy(control), 'danger')]
  if (status === 'running') return [...decide, action('pause', C.pause, C.pauseBody),
    // At 100% everyone already takes part, so "Let more people in" is left out rather than shown disabled.
    action('add-metric', READINESS_COPY.addGoal, ''), ...(allocation !== undefined && allocation >= 100 ? []
      : [action('allocate', READINESS_COPY.allocate, REVIEW_COPY.allocationBody)]), ...reschedule, action('stop', C.stop, stopCopy(control), 'danger')]
  if (status === 'stopped') return [start, ...decide, {
    ...action('archive', C.archive, archiveCopy(control), 'secondary', { mode: 'stopped' }), hint: DELETE_TEST.archiveFirst,
  }]
  if (status !== 'decided') return []
  const groups = arms ?? []
  const winner = groups.find(group => group.key === decision?.winnerArm)
  const label = actionGroupLabel(decision?.winnerArm ?? 'control', winner?.label)
  const rolloutOpen = groups.some(group => group.key === 'holdout') && Boolean(decision?.winnerArm)
    && decision?.winnerArm !== 'control' && !decision?.holdoutReleasedAt
  const actions = [
    ...(rolloutOpen ? [action('release-holdout', C.release, releaseCopy(label))] : []),
    ...(kind !== 'code' ? [action('make-content', C.makeContent, makeContentCopy(label, kind), 'primary')] : []),
    ...(contentDone(decision?.contentReport) ? [action('after-content', C.finish, C.finishBody, 'secondary', { mode: 'after-content' })] : []),
    action('discard', C.discard, discardCopy(control), 'danger', { mode: 'discard' }, 'discard'),
    ...(kind === 'code' && winner && winner.kind !== 'holdout' ? [action('hard-coded', hardCodedLabel(label), C.hardCodedBody, 'primary', { mode: 'hard-coded' }, 'hard-coded')] : []),
  ]
  // The delete note belongs to an archive button only; "Make it the content" and "Discard winner" never carry it.
  const archiveOption = actions.find(item => item.id === 'after-content')
  if (archiveOption) archiveOption.hint = DELETE_TEST.archiveFirst
  return actions
}
