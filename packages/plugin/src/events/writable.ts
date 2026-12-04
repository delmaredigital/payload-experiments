import { validClickSource } from '../goals/key.js'
import type { MetricSource, ResolvedOptions } from '../types/contracts.js'

type Sources = Pick<ResolvedOptions, 'eventSources'> & {
  metricSources?: ReadonlyArray<Pick<MetricSource, 'id' | 'kind' | 'clientWritable'>>
}

/** Checks source configuration. Ingestion separately checks that the click key exists. */
export function browserWritableEvent(eventName: string, options: Sources): boolean {
  if (eventName.startsWith('click:')) return validClickSource(eventName)
  const metric = options.metricSources?.find(source => source.id === eventName)
  if (metric) return metric.clientWritable === true && metric.kind !== 'revenue'
  return options.eventSources?.some(source => source.name === eventName && source.clientWritable) ?? false
}

/** Built-in event metrics use the event name after the `events:` prefix. */
export function browserWritableMetric(source: string | undefined, options: Sources): boolean {
  if (!source) return false
  if (!source.startsWith('events:')) return browserWritableEvent(source, options)
  const eventName = source.slice(7)
  return options.eventSources?.some(event => event.name === eventName) === true && browserWritableEvent(eventName, options)
}
