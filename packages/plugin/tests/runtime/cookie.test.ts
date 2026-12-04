import { expect, test } from 'vitest'
import { NextRequest } from 'next/server.js'
import { cookieAttributes, encodeUnitCookie, mintUnitId, readSignedUnit, readUnitCookie, verifySignedUnit } from '../../src/runtime/cookie.js'
import { defineExperimentsProxyRuntime } from '../../src/runtime/proxyRuntime.js'
import { signPreviewToken, verifyPreviewToken } from '../../src/runtime/previewToken.js'
import { sign } from '../../src/runtime/signing.js'

const day = 86_400_000
const verifyUnitCookie = (value: string | undefined, keys: string[]) => verifySignedUnit(value, keys, day)?.unitId ?? null

test.each(['headers', 'request'])('signed-cookie reader chooses the last named cookie from %s with rotating secrets', mode => {
  const runtime = defineExperimentsProxyRuntime({ secret: ['new'.repeat(11), 'old'.repeat(11)], apiRoute: '/api', rateLimitUnit: false, cookie: { name: 'custom_xp' } })
  const headers = new Headers({ cookie: `xp_id=ignored; custom_xp=${encodeUnitCookie('first', ['new'.repeat(11)])}; custom_xp=${encodeUnitCookie('last', ['old'.repeat(11)])}` })
  const input = () => mode === 'headers' ? headers : new NextRequest('https://example.test/', { headers })
  expect(readUnitCookie(input(), runtime)).toBe('last')
  headers.set('cookie', `custom_xp=${encodeUnitCookie('first', ['new'.repeat(11)])}; custom_xp=unsigned`)
  expect(readUnitCookie(input(), runtime)).toBeNull()
  headers.delete('cookie')
  expect(readUnitCookie(input(), runtime)).toBeNull()
})

test('minted ids contain 128 random bits and cookies round trip through rotation', () => {
  const ids = Array.from({ length: 100 }, mintUnitId)
  expect(new Set(ids).size).toBe(100)
  for (const id of ids) {
    expect(id).toMatch(/^[A-Za-z0-9_-]{22}$/)
    expect(Buffer.from(id, 'base64url')).toHaveLength(16)
    expect(verifyUnitCookie(encodeUnitCookie(id, ['old'.repeat(11)]), ['new'.repeat(11), 'old'.repeat(11)])).toBe(id)
  }
})
test('tampered, truncated, wrong-secret and malformed cookies return null without throwing', () => {
  const cookie = encodeUnitCookie('visitor', ['key'])
  for (const invalid of [undefined, '', 'unsigned', cookie.slice(0, -1), cookie.replace('visitor', 'attacker'), `${cookie}.extra`, `.${cookie}`, `${cookie}\n`]) {
    expect(verifyUnitCookie(invalid, ['key'])).toBeNull()
  }
  expect(verifyUnitCookie(cookie, ['wrong'])).toBeNull()
  expect(verifyUnitCookie(cookie, [])).toBeNull()
  expect(() => encodeUnitCookie('id.with.dot', ['key'])).toThrow()
})
test('verifies both signed times and expires timed and upgraded legacy IDs', () => {
  const old = ['old'], rotated = ['new', ...old], time = 1_800_000_000_123
  const legacy = `visitor.${sign('xp:unit:visitor', old)}`
  const renewed = time + day / 2
  const timed = encodeUnitCookie('visitor', old, time, renewed)
  const upgraded = encodeUnitCookie('visitor', old, 'legacy', renewed)
  const payload = `visitor.${time}.${renewed}`
  expect(timed).toBe(`v2.${payload}.${sign(`xp:unit:v2:${payload}`, old)}`)
  expect(verifySignedUnit(legacy, rotated, day, renewed)).toEqual({ unitId: 'visitor', issuedAtMs: 'legacy', renewedAtMs: null })
  expect(verifySignedUnit(timed, rotated, day, renewed + day - 1)).toEqual({ unitId: 'visitor', issuedAtMs: time, renewedAtMs: renewed })
  expect(verifySignedUnit(upgraded, rotated, day, renewed + day - 1)).toEqual({ unitId: 'visitor', issuedAtMs: 'legacy', renewedAtMs: renewed })
  for (const value of [timed, upgraded]) expect(verifySignedUnit(value, rotated, day, renewed + day)).toBeNull()
  expect(verifySignedUnit(timed.replace(String(time), 'legacy'), rotated, day, renewed)).toBeNull()
  expect(verifySignedUnit(timed.replace(String(renewed), String(renewed + 1)), rotated, day, renewed)).toBeNull()
  expect(() => encodeUnitCookie('visitor', old, renewed, time)).toThrow('Invalid unit cookie time')
})
test.each([undefined, '2027-01-01'])('legacy cookies stop verifying at the configured UTC boundary (%s)', legacyCutoff => {
  const secret = 'key'.repeat(11), secrets = [secret]
  const runtime = defineExperimentsProxyRuntime({ secret, apiRoute: '/api', rateLimitUnit: false, cookie: { legacyCutoff } })
  const boundary = Date.parse(legacyCutoff ?? '2028-01-07')
  const legacy = new Headers({ cookie: `xp_id=returning.${sign('xp:unit:returning', secrets)}` })
  expect(readSignedUnit(legacy, runtime, boundary - 1)).toEqual({ unitId: 'returning', issuedAtMs: 'legacy', renewedAtMs: null })
  expect(readSignedUnit(legacy, runtime, boundary)).toBeNull()
  const upgraded = new Headers({ cookie: `xp_id=${encodeUnitCookie('returning', secrets, 'legacy', boundary - 1)}` })
  expect(readSignedUnit(upgraded, runtime, boundary - 1)).toEqual({ unitId: 'returning', issuedAtMs: 'legacy', renewedAtMs: boundary - 1 })
  expect(readSignedUnit(upgraded, runtime, boundary)).toBeNull()
  const current = new Headers({ cookie: `xp_id=${encodeUnitCookie('current', secrets, boundary - 1)}` })
  expect(readSignedUnit(current, runtime, boundary)?.unitId).toBe('current')
})
test('cookie attributes use seconds, defaults and Secure only on https', () => {
  const runtime = defineExperimentsProxyRuntime({ secret: 'key'.repeat(11), apiRoute: '/api', rateLimitUnit: false })
  expect(cookieAttributes(runtime, { https: false })).toEqual({ httpOnly: true, sameSite: 'lax', path: '/', maxAge: 365 * 86400 })
  const custom = defineExperimentsProxyRuntime({ secret: 'key'.repeat(11), apiRoute: '/api', rateLimitUnit: false, cookie: { maxAgeDays: 30, domain: '.example.com' } })
  expect(cookieAttributes(custom, { https: true })).toEqual({ httpOnly: true, sameSite: 'lax', path: '/', maxAge: 30 * 86400, domain: '.example.com', secure: true })
  expect(cookieAttributes(custom, { https: false })).not.toHaveProperty('secure')
})
test('a fractional lifetime uses the same whole seconds in the cookie and verifier', () => {
  const secrets = ['key'.repeat(11)], issued = 1_800_000_000_000
  const runtime = defineExperimentsProxyRuntime({ secret: secrets, apiRoute: '/api', rateLimitUnit: false, cookie: { maxAgeDays: 2.5 / 86400 } })
  const headers = new Headers({ cookie: `xp_id=${encodeUnitCookie('visitor', secrets, issued)}` })
  expect(cookieAttributes(runtime, { https: true }).maxAge).toBe(2)
  expect(readSignedUnit(headers, runtime, issued + 1_999)?.unitId).toBe('visitor')
  expect(readSignedUnit(headers, runtime, issued + 2_000)).toBeNull()
})
test('cookie and preview MACs are domain-separated even with identical valid bodies', () => {
  const now = 1_800_000_000, secrets = ['key']
  const preview = signPreviewToken({ e: 'experiment', a: 'variantA', p: 1, exp: now + 3600 }, secrets, now)
  const [body, previewMac] = preview.split('.')
  const cookie = `${body}.${sign(`xp:unit:${body}`, secrets)}`
  expect(verifyUnitCookie(preview, secrets)).toBeNull()
  expect(verifyPreviewToken(cookie, secrets, now)).toBeNull()
  expect(cookie).toBe(`${body}.${sign(`xp:unit:${body}`, secrets)}`)
  expect(previewMac).toBe(sign(`xp:preview:${body}`, secrets))
  expect(verifySignedUnit(cookie, secrets, day, now * 1000)?.unitId).toBe(body)
  expect(verifyPreviewToken(preview, secrets, now)).not.toBeNull()
  // Previously signed untagged values cannot cross into either codec.
  const untagged = `${body}.${sign(body!, secrets)}`
  expect(verifyUnitCookie(untagged, secrets)).toBeNull()
  expect(verifyPreviewToken(untagged, secrets, now)).toBeNull()
})
