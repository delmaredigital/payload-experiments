import type { ResolvedOptions } from '../types/contracts.js'
import type { SerializedAttributeKeys, SerializedFlagPoint, SerializedMetricSource } from '../types/admin.js'
import { browserWritableMetric } from '../events/writable.js'
import { goalSourceLabel } from '../goals/sourceLabel.js'

export function serializeFlagPoints(options: ResolvedOptions): SerializedFlagPoint[] {
  return (options.flagPoints ?? []).map(({ id, label, description, params, defaultParams }) => ({
    id, label, ...(description === undefined ? {} : { description }), params, defaultParams, effectiveDefaults: defaultParams,
  }))
}

export function serializeMetricSources(options: ResolvedOptions): SerializedMetricSource[] {
  return [
    { id: 'click:', label: 'A click on the page', kind: 'binomial', keyedBy: 'visitor', clientWritable: true },
    ...(options.metricSources ?? []).map(({ id, label, kind, keyedBy }) => ({
      id, label: label?.trim() || goalSourceLabel(id), kind, keyedBy, clientWritable: browserWritableMetric(id, options),
    })),
    ...(options.eventSources ?? []).map(({ name }) => ({
      id: `events:${name}`, label: goalSourceLabel(name), kind: 'binomial' as const, keyedBy: 'visitor' as const, clientWritable: browserWritableMetric(`events:${name}`, options),
    })),
  ]
}

export function serializeAttributeKeys(options: ResolvedOptions): SerializedAttributeKeys {
  return Object.fromEntries(Object.entries(options.attributeKeys ?? {}).map(([key, { type, values }]) => [
    key, { type, ...(values ? { values: [...values] } : {}) },
  ]))
}
