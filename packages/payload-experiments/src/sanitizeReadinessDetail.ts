import type { ReadinessCode } from './types/endpoints.js'

const object = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value)
// The runtime's slug/key alphabet, bounded even for host-provided parameter keys.
const key = (value: unknown): value is string => typeof value === 'string' && value.length <= 128 && /^[A-Za-z0-9_-]+$/.test(value)
const arm = (value: unknown): value is string => typeof value === 'string' && ['control', 'variantA', 'variantB', 'variantC', 'holdout'].includes(value)
const path = (value: unknown): value is string => typeof value === 'string' && value.length <= 128 && value.startsWith('/')
  && !value.includes('//') && !/[^A-Za-z0-9_/-]/.test(value)
const failure = (value: unknown) => value === 'placements-failed' || value === 'forbidden' || value === 'not-found'
const occupancy = (detail: unknown) => {
  const entry = object(detail) ? detail.occupancy : undefined
  if (!object(entry) || typeof entry.otherTestName !== 'string' || typeof entry.from !== 'string' ||
    !Number.isFinite(Date.parse(entry.from)) || !['page', 'setting', 'traffic group'].includes(String(entry.place))) return undefined
  return { otherTestName: entry.otherTestName.slice(0, 128), from: entry.from, place: entry.place,
    ...(typeof entry.timeZone === 'string' && entry.timeZone.length <= 64 ? { timeZone: entry.timeZone } : {}) }
}

/** Summary details project known shapes rather than recursively copying host objects.
 * Only manager readiness includes the named test and date for an occupancy conflict.
 * Other checks use authored client fallbacks and need no detail (including slot
 * counts and layer capacity, which are not identifiers). Empty slots carry only version keys.
 */
export function sanitizeReadinessDetail(code: ReadinessCode, detail: unknown, draftReadySlots: readonly string[] = []): unknown {
  switch (code) {
    case 'goal-in-some-versions': {
      const rows = Array.isArray(detail) ? detail : [detail]
      return rows.filter(object).filter(row => key(row.metricId) || typeof row.metricId === 'number' && Number.isSafeInteger(row.metricId)).map(row => ({ metricId: row.metricId }))
    }
    case 'placement-unchecked':
      return object(detail) ? Object.fromEntries(Object.entries(detail).filter(([k, v]) => k === 'path' ? path(v) : ['collection', 'id'].includes(k) && (key(v) || typeof v === 'number' && Number.isSafeInteger(v)))) : undefined
    case 'placement-unpublished':
    case 'duplicate-version-row':
    case 'interacting-tests':
      return Array.isArray(detail) ? detail.filter(object).map(row => Object.fromEntries(Object.entries(row).filter(([k, v]) => ['collection', 'id', 'experimentId', 'slug'].includes(k) ? key(v) || typeof v === 'number' && Number.isSafeInteger(v) : k === 'path' ? path(v) : k === 'status' ? ['running', 'decided'].includes(String(v)) : k === 'version' && typeof v === 'boolean'))) : undefined
    case 'version-same-address':
      return object(detail) && arm(detail.arm) && arm(detail.otherArm) && path(detail.path)
        ? { arm: detail.arm, otherArm: detail.otherArm, path: detail.path } : undefined
    case 'version-identical':
      return object(detail) && arm(detail.arm) && key(detail.collection) && (key(detail.id) || typeof detail.id === 'number' && Number.isSafeInteger(detail.id))
        ? { arm: detail.arm, collection: detail.collection, id: detail.id, ...(path(detail.path) ? { path: detail.path } : {}) } : undefined
    case 'block-path-rule':
      return object(detail) && Array.isArray(detail.rules) && detail.rules.length
        && detail.rules.every(index => Number.isSafeInteger(index) && index >= 0)
        ? { rules: detail.rules } : undefined
    case 'no-placements':
      return failure(detail) ? detail : undefined
    case 'empty-slot': {
      const rows = (Array.isArray(detail) ? detail : [detail]).filter(object)
      const missing = [...new Set(rows.flatMap(row => Array.isArray(row.missing) ? row.missing : [])
        .filter(value => arm(value) && value !== 'holdout'))]
      if (!missing.length) return undefined
      const reportedReady = object(detail) && Array.isArray(detail.draftReady) ? detail.draftReady : draftReadySlots
      const draftReady = missing.filter(slot => reportedReady.includes(slot))
      return { missing, ...(draftReady.length ? { draftReady } : {}) }
    }
    case 'placement-removed':
      return undefined
    case 'page-in-use': {
      if (!object(detail) || !Array.isArray(detail.paths)) return undefined
      const paths = detail.paths.filter(path)
      const peer = occupancy(detail)
      return paths.length || peer ? { paths, ...(peer ? { occupancy: peer } : {}) } : undefined
    }
    case 'flag-point-busy':
    case 'layer-full': {
      const peer = occupancy(detail)
      return peer ? { occupancy: peer } : undefined
    }
    case 'page-target-unpublished':
      // Paths only: no query, fragment, whitespace, URL authority or encoded text.
      return path(detail) ? detail : undefined
    case 'flag-params-invalid': {
      if (!Array.isArray(detail) || !detail.length || !detail.every(item => object(item) && arm(item.arm) && key(item.field))) return undefined
      return detail.map(item => ({ arm: item.arm, field: item.field }))
    }
    case 'flag-placement-missing': {
      if (failure(detail)) return detail
      if (!object(detail) || !Array.isArray(detail.missing) || !detail.missing.every(arm)
        || !Array.isArray(detail.placements) || !detail.placements.every(item => object(item) && arm(item.arm))) return undefined
      return { missing: detail.missing, placements: detail.placements.map(item => ({ arm: item.arm })) }
    }
    case 'cohort-source-invalid':
    case 'cohort-cycle':
    case 'cohort-source-open':
      return typeof detail === 'object' && detail !== null && 'rule' in detail && Number.isSafeInteger(detail.rule)
        ? { rule: detail.rule, ...('reason' in detail && typeof detail.reason === 'string' ? { reason: detail.reason } : {}) } : undefined
    case 'undeclared-targeting-key':
    case 'invalid-targeting-rule':
      return object(detail) && Array.isArray(detail.attributes) && detail.attributes.length && detail.attributes.every(key)
        ? { attributes: detail.attributes } : undefined
    default:
      return undefined
  }
}
