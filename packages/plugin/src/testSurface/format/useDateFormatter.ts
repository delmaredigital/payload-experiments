'use client'
import { useSyncExternalStore } from 'react'
import { createDateFormatter, formatDate, type DateFormatter } from './date.js'

const formatUtcDate = createDateFormatter('UTC')
const subscribe = () => () => {}

/** Use the same dates during SSR and hydration, then read the browser's time zone. */
export function useDateFormatter(): DateFormatter {
  return useSyncExternalStore(subscribe, () => formatDate, () => formatUtcDate)
}
