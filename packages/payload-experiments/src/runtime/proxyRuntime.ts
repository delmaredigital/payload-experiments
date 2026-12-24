import { XP_COOKIE } from '../constants.js'
import type { ExperimentsProxyRuntime, ExperimentsProxyRuntimeOptions } from '../types/runtime.js'
import { assertSigningSecrets } from './signing.js'
import { assertCookieOptions } from './cookieOptions.js'

export function assertUnitRateLimit(rateLimitUnit: unknown): void {
  if (rateLimitUnit !== false && typeof rateLimitUnit !== 'function') {
    throw new Error('Experiments requires rateLimitUnit to be a client-address rate limiter, or false if you rate-limit unit issuance upstream.')
  }
}

export function defineExperimentsProxyRuntime(opts: ExperimentsProxyRuntimeOptions): ExperimentsProxyRuntime {
  const secrets = typeof opts.secret === 'string' ? [opts.secret] : opts.secret
  assertSigningSecrets(secrets)
  assertUnitRateLimit(opts.rateLimitUnit)
  if (opts.lookupCohorts !== undefined && typeof opts.lookupCohorts !== 'function') {
    throw new Error('Experiments requires lookupCohorts to be a function when configured.')
  }
  const maxAgeDays = opts.cookie?.maxAgeDays
  const cookie = Object.freeze({ ...opts.cookie, name: opts.cookie?.name ?? XP_COOKIE, maxAgeDays: maxAgeDays === undefined ? 365 : maxAgeDays })
  assertCookieOptions(cookie)
  return Object.freeze({
    secrets: Object.freeze([...secrets]), apiRoute: opts.apiRoute, cookie,
    loadManifest: opts.loadManifest, getUnit: opts.getUnit, rateLimitUnit: opts.rateLimitUnit, lookupCohorts: opts.lookupCohorts,
  })
}
