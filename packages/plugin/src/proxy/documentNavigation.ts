import type { NextRequest } from 'next/server'

/** Only a page navigation can mint the cookie for its own first render. */
export function isDocumentNavigation({ method, headers }: NextRequest): boolean {
  if (method !== 'GET') return false
  if (headers.has('rsc') || headers.has('next-router-prefetch') || headers.has('next-router-segment-prefetch')
    || headers.has('x-middleware-prefetch') || ['purpose', 'sec-purpose', 'x-moz'].some(name => /\b(?:prefetch|prerender)\b/i.test(headers.get(name) ?? ''))) return false

  const mode = headers.get('sec-fetch-mode')
  if (mode !== null && mode !== 'navigate') return false
  const destination = headers.get('sec-fetch-dest')
  if (destination !== null) return destination === 'document'

  // Older browsers still advertise HTML for a document navigation.
  return (headers.get('accept') ?? '').split(',').some(value => {
    const [type, ...params] = value.trim().toLowerCase().split(';')
    return (type === 'text/html' || type === 'application/xhtml+xml')
      && !params.some(param => /^\s*q\s*=\s*0(?:\.0*)?\s*$/.test(param))
  })
}
