import { randomBytes } from 'node:crypto'
import { NextRequest } from 'next/server.js'
import type { ExperimentsProxyRuntime } from '../types/runtime.js'
import { sign, verify } from './signing.js'

export function mintUnitId(): string {
  return randomBytes(16).toString('base64url')
}

export function encodeUnitCookie(unitId: string, secrets: readonly string[], issuedAtMs = Date.now()): string {
  if (!/^[A-Za-z0-9_-]+$/.test(unitId)) throw new Error('Invalid unit id')
  if (!Number.isSafeInteger(issuedAtMs) || issuedAtMs < 0) throw new Error('Invalid unit issue time')
  return `v2.${unitId}.${issuedAtMs}.${sign(`xp:unit:v2:${unitId}:${issuedAtMs}`, secrets)}`
}

interface SignedUnit {
  unitId: string
  issuedAtMs: number | null
}

export function verifySignedUnit(cookie: string | undefined, secrets: readonly string[]): SignedUnit | null {
  if (typeof cookie !== 'string') return null
  const timed = /^v2\.([A-Za-z0-9_-]+)\.(0|[1-9][0-9]{0,15})\.([A-Za-z0-9_-]{43})$/.exec(cookie)
  if (timed) {
    const unitId = timed[1]!, time = timed[2]!, mac = timed[3]!
    const issuedAtMs = Number(time)
    return Number.isSafeInteger(issuedAtMs) && verify(`xp:unit:v2:${unitId}:${time}`, mac, secrets) ? { unitId, issuedAtMs } : null
  }
  const match = /^([A-Za-z0-9_-]+)\.([A-Za-z0-9_-]{43})$/.exec(cookie)
  return match && verify(`xp:unit:${match[1]!}`, match[2]!, secrets) ? { unitId: match[1]!, issuedAtMs: null } : null
}

export function verifyUnitCookie(cookie: string | undefined, secrets: readonly string[]): string | null {
  return verifySignedUnit(cookie, secrets)?.unitId ?? null
}

/** Use Next's cookie selection everywhere: the last cookie of a given name wins. */
export function readUnitCookie(input: Headers | NextRequest, runtime: Pick<ExperimentsProxyRuntime, 'cookie' | 'secrets'>): string | null {
  return readSignedUnit(input, runtime)?.unitId ?? null
}

export function readSignedUnit(input: Headers | NextRequest, runtime: Pick<ExperimentsProxyRuntime, 'cookie' | 'secrets'>): SignedUnit | null {
  const request = input instanceof Headers ? new NextRequest('https://xp.invalid/', { headers: input }) : input
  return verifySignedUnit(request.cookies.get(runtime.cookie.name)?.value, runtime.secrets)
}

export function cookieAttributes(runtime: Pick<ExperimentsProxyRuntime, 'cookie'>, { https }: { https: boolean }) {
  return {
    httpOnly: true, sameSite: 'lax' as const, path: '/',
    maxAge: runtime.cookie.maxAgeDays * 86400,
    ...(https ? { secure: true } : {}),
    ...(runtime.cookie.domain ? { domain: runtime.cookie.domain } : {}),
  }
}
