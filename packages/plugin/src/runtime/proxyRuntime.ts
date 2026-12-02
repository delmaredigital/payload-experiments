import { XP_COOKIE } from '../constants.js'
import type { ExperimentsProxyRuntime, ExperimentsProxyRuntimeOptions } from '../types/runtime.js'
import { assertSigningSecrets } from './signing.js'
export function defineExperimentsProxyRuntime(opts: ExperimentsProxyRuntimeOptions): ExperimentsProxyRuntime {
  const secrets = typeof opts.secret === 'string' ? [opts.secret] : opts.secret
  assertSigningSecrets(secrets)
  const cookie = Object.freeze({ ...opts.cookie, name: opts.cookie?.name ?? XP_COOKIE, maxAgeDays: opts.cookie?.maxAgeDays ?? 365 })
  return Object.freeze({ secrets: Object.freeze([...secrets]), apiRoute: opts.apiRoute, cookie, loadManifest: opts.loadManifest, getUnit: opts.getUnit })
}
