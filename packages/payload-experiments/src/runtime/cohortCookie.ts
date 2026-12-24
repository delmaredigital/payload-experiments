import type { Manifest } from '../types/manifest.js'
import { DAY_MS } from './cookieOptions.js'
import type { AssignmentUnit, CohortState } from './eligibility.js'
import { sign, verify } from './signing.js'

export const cohortCookieMaxAgeMs = DAY_MS
const MAX_BYTES = 1024
const ENTRY = /^([a-zA-Z0-9_-]+):([01])$/
type Identity = Pick<AssignmentUnit, 'visitorId' | 'userId'>
type CohortCookie = { issuedAtMs: number; entries: Map<string, boolean> }

const message = ({ visitorId, userId }: Identity, issuedAtMs: number, entries: string) =>
  'xp:cohort:' + ['v1', visitorId ?? '', userId ?? '', issuedAtMs, entries].join('|')

export function readCohortCookie(value: string | undefined, identity: Identity, secrets: readonly string[], nowMs: number): CohortCookie | null {
  if (!value || Buffer.byteLength(value) > MAX_BYTES) return null
  const match = /^v1\.(0|[1-9][0-9]{0,15})\.([A-Za-z0-9_:,-]+)\.([A-Za-z0-9_-]{43})$/.exec(value)
  if (!match || encodeURIComponent(value).length > MAX_BYTES) return null
  const issuedAtMs = Number(match[1]), encoded = match[2]!
  const age = nowMs - issuedAtMs
  if (!Number.isSafeInteger(issuedAtMs) || !(age >= 0 && age < cohortCookieMaxAgeMs)
    || !verify(message(identity, issuedAtMs, encoded), match[3]!, secrets)) return null
  const entries = new Map<string, boolean>()
  for (const entry of encoded.split(',')) {
    const parsed = ENTRY.exec(entry)
    if (!parsed || entries.has(parsed[1]!)) return null
    entries.set(parsed[1]!, parsed[2] === '1')
  }
  return { issuedAtMs, entries }
}

export function closedCohortKeys(manifest: Manifest, nowMs: number): Set<string> {
  const closed = new Set<string>(), open = new Set<string>()
  for (const entry of manifest.experiments) {
    for (const { key, sourceClosedAt } of entry.cohorts ?? []) {
      if (sourceClosedAt !== null && Date.parse(sourceClosedAt) <= nowMs) closed.add(key)
      else open.add(key)
    }
  }
  // Multiple tests can reference a key. Cache only when every reference agrees it is closed.
  for (const key of open) closed.delete(key)
  return closed
}

export function updateCohortCookie(current: CohortCookie | null, answered: CohortState, closed: ReadonlySet<string>,
  identity: Identity, secrets: readonly string[], nowMs: number): { value: string; maxAge: number } | undefined {
  const entries = new Map([...answered].filter(([key]) => closed.has(key)))
  if (!entries.size) return undefined
  const issuedAtMs = current?.issuedAtMs ?? nowMs
  const maxAge = Math.floor((cohortCookieMaxAgeMs - (nowMs - issuedAtMs)) / 1000)
  if (maxAge <= 0) return undefined
  for (const [key, member] of current?.entries ?? []) {
    if (closed.has(key) && !entries.has(key)) entries.set(key, member)
  }
  const prefix = `v1.${issuedAtMs}.`
  let size = prefix.length + 44 // Dot and 43-character MAC.
  const encoded: string[] = []
  for (const [key, member] of entries) {
    const entry = `${key}:${member ? 1 : 0}`
    if (!ENTRY.test(entry)) continue
    // Next percent-encodes both the entry's colon and the comma separator.
    size += encodeURIComponent(entry).length + (encoded.length ? 3 : 0)
    if (size > MAX_BYTES) break
    encoded.push(entry)
  }
  if (!encoded.length) return undefined
  const body = encoded.join(',')
  return { value: `${prefix}${body}.${sign(message(identity, issuedAtMs, body), secrets)}`, maxAge }
}
