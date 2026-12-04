import type { PayloadRequest } from 'payload'
import type { ExperimentsServerRuntime } from './runtime.js'
import type { ArmSlot } from './puck.js'
import type { TargetingOp } from '../targeting/ops.js'

export type DocId = string | number
export interface PreviewPlacement {
  collection: string; id: DocId; title: string; published: boolean
  /** The published main row's string slug, including on draft placements; absent for unpublished documents, never a draft/version row's slug. */
  slug?: string
}
export type Attributes = Record<string, string | number | boolean>
export type ExposurePolicy = 'render' | 'viewport' | 'pageview' | 'manual'
export type ExperimentKind = 'block' | 'page' | 'flag' | 'code'
export type Status = 'draft' | 'running' | 'paused' | 'stopped' | 'decided' | 'archived'
export type UnitType = 'visitor' | 'user'
import type { ArmKey } from './armKey.js'
export type { ArmKey }
export type ArmKind = 'control' | 'variant' | 'holdout'
export interface TargetingRule { kind?: 'attribute'; attribute: string; op: TargetingOp; value: string | number | boolean | string[] }
export interface Arm { key: ArmKey; label: string; weight: number; kind: ArmKind; slot?: ArmSlot; params?: Record<string, unknown>; pageTarget?: string }
export interface ParamField {
  type: 'text' | 'textarea' | 'number' | 'checkbox' | 'select'
  label: string
  required?: boolean
  options?: Array<{ label: string; value: string }>
  min?: number
  max?: number
}
export interface MetricSource {
  id: string; label: string; kind: 'binomial' | 'count' | 'revenue'; keyedBy: UnitType; clientWritable?: boolean
  query(args: { from: Date; to: Date; unitIds?: string[] }): Promise<Array<{ unitId: string; value: number; ts: Date }>>
  covariate?(args: { units: Array<{ unitId: string; firstExposureTs: Date }>; lookbackDays: number }): Promise<Array<{ unitId: string; value: number }>>
}
export interface FlagPoint {
  id: string; label: string; description?: string; params: Record<string, ParamField>; defaultParams: Record<string, unknown>
  placements?(args: { experimentId: DocId; arms: string[]; req: PayloadRequest }): Promise<Array<{ arm: string; ok: boolean; detail?: string }>>
  makeContent?(args: { experimentId: DocId; winner: { arm: string; params: Record<string, unknown> }; req: PayloadRequest }): Promise<void>
}
/** Combine a trusted client-address cap with a limit for the verified unit. */
export type RateLimiter = (args: { req: PayloadRequest; unitId: string; unitType: UnitType }) => boolean | Promise<boolean>
export type ExperimentsAccess = (args: { req: PayloadRequest }) => boolean | Promise<boolean>
export interface ExperimentsPageCollection {
  slug: string
  contentOf?: (doc: Record<string, unknown>) => unknown
  copyHint?: string
  copyUrl?: string
  copyLabel?: string
  /** Enable draft copying for this collection. Omit or set false to use manual setup. */
  copy?: boolean | {
    /** Override fields for the proposed address, or return null for manual setup. Can run more than once and must not write. */
    overrides: (doc: Record<string, unknown>, context: {
      req: PayloadRequest; path: string; suffix: string
    }) => Record<string, unknown> | null | Promise<Record<string, unknown> | null>
  }
  pathOf: (doc: Record<string, unknown>) => string | null
  /** Lookup with the supplied req and overrideAccess: false. Under an anonymous req (results checks) only published pages are visible, so a hit is { published: true } or null. Under a req that can read drafts (Start), a draft-only page may be reported as { published: false }. */
  findByPath: (path: string, req: PayloadRequest) => Promise<{ id: string | number; published: boolean } | null>
}
export interface ExperimentsPluginOptions<TUser extends { id: string | number } = { id: string | number }> {
  runtime: ExperimentsServerRuntime<TUser>
  access: { manage: ExperimentsAccess; admin?: ExperimentsAccess; readResults?: ExperimentsAccess; readIdentities?: ExperimentsAccess }
  /** Default IANA time zone for experiment schedules. */
  timeZone?: string
  cohorts?: { proxyLookup: boolean }
  theme?: { accent?: string }
  admin?: {
    editorUrl?: (args: { collection: string; id: DocId; draft?: boolean; editor: 'puck' | 'blocks' | 'page'; doc?: Record<string, unknown> }) => string
    previewUrl?: (placement: PreviewPlacement) => string | null | undefined | Promise<string | null | undefined>
    descriptions?: { page?: string; block?: string; document?: string; setting?: string }
  }
  metricSources?: MetricSource[]
  eventSources?: Array<string | { name: string; clientWritable: boolean }>
  flagPoints?: FlagPoint[]
  attributeKeys?: Record<string, { type: 'string' | 'number' | 'boolean'; values?: string[] }>
  pages?: { collections: ExperimentsPageCollection[] }
  blocks?: { collections: Array<{ slug: string; field: string; blockSlug?: string; appliesTo?: (doc: Record<string, unknown>) => boolean }> }
  puck?: { enabled: boolean; collections: Array<string | { slug: string; field?: string }> }
  events: {
    retentionDays?: number; maxBodyBytes?: number; rateLimit: RateLimiter | false; dimensions?: string[]
    /** Public HTTP(S) origin for clients without Fetch Metadata. Defaults to Payload's serverURL. */
    origin?: string
  }
}
/** Options required by the route table; CORE-02c resolves optional defaults. */
export type ResolvedOptions<TUser extends { id: string | number } = { id: string | number }> = Omit<ExperimentsPluginOptions<TUser>, 'eventSources'> & {
  eventSources?: Array<{ name: string; clientWritable: boolean }>
}
