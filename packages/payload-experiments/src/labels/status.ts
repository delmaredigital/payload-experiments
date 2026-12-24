import type { Status } from '../types/status.js'

export const STATUS_LABELS = {
  draft: 'Draft', running: 'Running', stopped: 'Stopped', decided: 'Decided', archived: 'Archived',
  scheduled: 'Scheduled', paused: 'Paused',
} satisfies Record<Status | 'scheduled', string>
export type DisplayStatus = keyof typeof STATUS_LABELS

export function displayStatus({ status, startedAt }: { status: Status; startedAt?: string | null }, now = Date.now()): DisplayStatus {
  return status === 'running' && Date.parse(startedAt ?? '') > now ? 'scheduled' : status
}
