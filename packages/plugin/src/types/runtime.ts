import type { Payload } from 'payload'
import type { NextRequest } from 'next/server'
import type { Attributes } from './contracts.js'
import type { Manifest } from './manifest.js'
import type { CohortLookup } from '../runtime/cohortLookup.js'

type CookieOptions = {
  name?: string
  maxAgeDays?: number
  /** Reject pre-rc.9 visitor IDs, including upgraded cookies, starting on this UTC date. Can only shorten the release cutoff. */
  legacyCutoff?: string
  domain?: string
  /** Called with a request whose URL is a placeholder outside the proxy; read cookies and headers only. */
  consent?(req: NextRequest): boolean
}

export interface ExperimentsProxyRuntimeOptions {
  secret: string | string[]
  apiRoute: string
  /** Limit new visitor IDs by trusted client address, or pass false when protected upstream. */
  rateLimitUnit: false | ((req: NextRequest) => boolean | Promise<boolean>)
  cookie?: CookieOptions
  loadManifest?: (opts?: { ifRevision?: number }) => Promise<Manifest | 'not-modified' | null>
  lookupCohorts?: CohortLookup
  getUnit?: (req: NextRequest) => { userId?: string; attributes: Attributes; sessionUnknown?: boolean } | Promise<{ userId?: string; attributes: Attributes; sessionUnknown?: boolean }>
}
export interface ExperimentsProxyRuntime {
  /** @internal Clock shared by assignment and exposure validation. */
  readonly now?: () => Date
  readonly secrets: readonly string[]
  readonly apiRoute: string
  readonly rateLimitUnit: ExperimentsProxyRuntimeOptions['rateLimitUnit']
  readonly cookie: CookieOptions & { name: string; maxAgeDays: number }
  readonly loadManifest?: ExperimentsProxyRuntimeOptions['loadManifest']
  readonly lookupCohorts?: CohortLookup
  readonly getUnit?: ExperimentsProxyRuntimeOptions['getUnit']
}
export interface ExperimentsServerRuntimeOptions<TUser extends { id: string | number } = { id: string | number }> {
  getPayload: () => Promise<Payload>
  getUser?: () => Promise<TUser | null>
  userIdOf?: (user: TUser) => string
  attributesOf?: (user: TUser | null) => Partial<Attributes>
}
export interface ExperimentsServerRuntime<TUser extends { id: string | number } = { id: string | number }> {
  proxyRuntime: ExperimentsProxyRuntime
  getPayload: ExperimentsServerRuntimeOptions<TUser>['getPayload']
  getUser?: ExperimentsServerRuntimeOptions<TUser>['getUser']
  userIdOf: NonNullable<ExperimentsServerRuntimeOptions<TUser>['userIdOf']>
  attributesOf: NonNullable<ExperimentsServerRuntimeOptions<TUser>['attributesOf']>
}
