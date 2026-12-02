import { randomBytes } from 'node:crypto'
import { NextRequest } from 'next/server.js'
import type { ExperimentsProxyRuntime } from '../types/runtime.js'
import { DAY_MS, LEGACY_COOKIE_CUTOFF_MS } from './cookieOptions.js'
import { sign, verify } from './signing.js'

export function mintUnitId(): string {
  return randomBytes(16).toString('base64url')
}

export function encodeUnitCookie(unitId: string, secrets: readonly string[], issuedAtMs: number | 'legacy' = Date.now(), renewedAtMs = issuedAtMs === 'legacy' ? Date.now() : issuedAtMs): string {
  if (!/^[A-Za-z0-9_-]+$/.test(unitId)) throw new Error('Invalid unit id')
  if (!validTimes(issuedAtMs, renewedAtMs)) throw new Error('Invalid unit cookie time')
  const payload = `${unitId}.${issuedAtMs}.${renewedAtMs}`
  return `v2.${payload}.${sign(`xp:unit:v2:${payload}`, secrets)}`
}

interface SignedUnit {
  unitId: string
  issuedAtMs: number | 'legacy'
  renewedAtMs: number | null
}

function validTimes(issuedAtMs: number | 'legacy', renewedAtMs: number): boolean {
  return Number.isSafeInteger(renewedAtMs) && renewedAtMs >= 0 && (issuedAtMs === 'legacy'
    || (Number.isSafeInteger(issuedAtMs) && issuedAtMs >= 0 && issuedAtMs <= renewedAtMs))
}

export function verifySignedUnit(cookie: string | undefined, secrets: readonly string[], maxAgeMs: number, now = Date.now(), legacyCutoffMs = LEGACY_COOKIE_CUTOFF_MS): SignedUnit | null {
  if (typeof cookie !== 'string') return null
  const acceptsLegacy = now < Math.min(legacyCutoffMs, LEGACY_COOKIE_CUTOFF_MS)
  const timed = /^v2\.(([A-Za-z0-9_-]+)\.(legacy|0|[1-9][0-9]{0,15})\.(0|[1-9][0-9]{0,15}))\.([A-Za-z0-9_-]{43})$/.exec(cookie)
  if (timed) {
    const payload = timed[1]!, unitId = timed[2]!, time = timed[3]!, renewal = timed[4]!, mac = timed[5]!
    const issuedAtMs = time === 'legacy' ? time : Number(time)
    const renewedAtMs = Number(renewal)
    if (issuedAtMs === 'legacy' && !acceptsLegacy) return null
    return validTimes(issuedAtMs, renewedAtMs) && now - renewedAtMs < maxAgeMs
      && verify(`xp:unit:v2:${payload}`, mac, secrets) ? { unitId, issuedAtMs, renewedAtMs } : null
  }
  if (!acceptsLegacy) return null
  const match = /^([A-Za-z0-9_-]+)\.([A-Za-z0-9_-]{43})$/.exec(cookie)
  return match && verify(`xp:unit:${match[1]!}`, match[2]!, secrets) ? { unitId: match[1]!, issuedAtMs: 'legacy', renewedAtMs: null } : null
}

export function unitCookieMaxAgeMs(runtime: Pick<ExperimentsProxyRuntime, 'cookie'>): number {
  // Set-Cookie's Max-Age is an integer number of seconds. Verify the same lifetime.
  return Math.floor(runtime.cookie.maxAgeDays * (DAY_MS / 1000)) * 1000
}

/** Use Next's cookie selection everywhere: the last cookie of a given name wins. */
export function readUnitCookie(input: Headers | NextRequest, runtime: Pick<ExperimentsProxyRuntime, 'cookie' | 'secrets'>): string | null {
  return readSignedUnit(input, runtime)?.unitId ?? null
}

export function readSignedUnit(input: Headers | NextRequest, runtime: Pick<ExperimentsProxyRuntime, 'cookie' | 'secrets'>, now = Date.now()): SignedUnit | null {
  const request = input instanceof Headers ? new NextRequest('https://xp.invalid/', { headers: input }) : input
  const cutoff = runtime.cookie.legacyCutoff
  return verifySignedUnit(request.cookies.get(runtime.cookie.name)?.value, runtime.secrets, unitCookieMaxAgeMs(runtime), now,
    cutoff === undefined ? undefined : Date.parse(cutoff))
}

export function cookieAttributes(runtime: Pick<ExperimentsProxyRuntime, 'cookie'>, { https }: { https: boolean }) {
  return {
    httpOnly: true, sameSite: 'lax' as const, path: '/',
    maxAge: unitCookieMaxAgeMs(runtime) / 1000,
    ...(https ? { secure: true } : {}),
    ...(runtime.cookie.domain ? { domain: runtime.cookie.domain } : {}),
  }
}
