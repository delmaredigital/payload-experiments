import { expect, test } from 'vitest'
import { NextRequest, NextResponse } from 'next/server.js'
import { cohortCookieMaxAgeMs, readCohortCookie, updateCohortCookie } from '../../src/runtime/cohortCookie.js'

const secrets = ['current-cohort-cookie-signing-secret', 'previous-cohort-cookie-signing-secret']
const identity = { visitorId: 'visitor-x', userId: 'user-a' }
const now = Date.parse('2026-12-04T12:00:00Z')
const memberships = new Map([['one', true], ['two', false], ['open', true]])
const closed = new Set(['one', 'two', 'three'])
const initial = () => updateCohortCookie(null, memberships, closed, identity, [secrets[1]!], now)!

test('round trips both membership values with a rotated key and filters open-source entries', () => {
  const cookie = initial()
  expect(readCohortCookie(cookie.value, identity, secrets, now)).toEqual({
    issuedAtMs: now, entries: new Map([['one', true], ['two', false]]),
  })
})

test.each([{ visitorId: 'visitor-x', userId: 'user-b' }, { visitorId: 'visitor-x' }, { visitorId: 'visitor-y', userId: 'user-a' }])(
  'ignores memberships for a different request identity %j', other => {
    expect(readCohortCookie(initial().value, other, secrets, now)).toBeNull()
  },
)

test('ignores tampered, unparsable and expired cookies', () => {
  const { value } = initial()
  expect(readCohortCookie(value.replace('one:1', 'one:0'), identity, secrets, now)).toBeNull()
  expect(readCohortCookie('invalid', identity, secrets, now)).toBeNull()
  expect(readCohortCookie(value, identity, secrets, now + cohortCookieMaxAgeMs - 1)).not.toBeNull()
  expect(readCohortCookie(value, identity, secrets, now + cohortCookieMaxAgeMs)).toBeNull()
})

test('adding a closed key refreshes entry order without extending the cookie lifetime', () => {
  const current = readCohortCookie(initial().value, identity, secrets, now)
  const later = now + 1_000
  const next = updateCohortCookie(current, new Map([['three', true]]), closed, identity, secrets, later)!
  expect(next.maxAge).toBe((cohortCookieMaxAgeMs - 1_000) / 1_000)
  const read = readCohortCookie(next.value, identity, secrets, later)
  expect(read?.issuedAtMs).toBe(now)
  expect([...read!.entries.keys()]).toEqual(['three', 'one', 'two'])
})

test('evicts the oldest entries to fit 1024 encoded bytes', () => {
  const ids = Array.from({ length: 200 }, (_, i) => i.toString(16).padStart(16, '0'))
  const closed = new Set(ids)
  const oldest = updateCohortCookie(null, new Map([[ids[0]!, true]]), closed, identity, secrets, now)!
  const current = readCohortCookie(oldest.value, identity, secrets, now)
  const next = updateCohortCookie(current, new Map(ids.slice(1).reverse().map(key => [key, true])), closed, identity, secrets, now)!
  const response = NextResponse.next()
  response.cookies.set('xp_c', next.value)
  const wire = response.headers.get('set-cookie')!.split(';')[0]!
  expect(Buffer.byteLength(wire.slice('xp_c='.length))).toBeLessThanOrEqual(1024)
  const request = new NextRequest('https://example.test', { headers: { cookie: wire } })
  expect(request.cookies.get('xp_c')?.value).toBe(next.value)
  const read = readCohortCookie(next.value, identity, secrets, now)
  expect(read?.entries.has(ids.at(-1)!)).toBe(true)
  expect(read?.entries.has(ids[0]!)).toBe(false)
})
