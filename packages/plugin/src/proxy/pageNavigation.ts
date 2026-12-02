import type { NextRequest } from 'next/server'

/** A document or an App Router navigation can mint the cookie for its own render. */
export function isPageNavigation({ method, headers }: NextRequest): boolean {
  if (method !== 'GET') return false
  if (headers.has('x-nextjs-data') || headers.has('next-router-prefetch') || headers.has('next-router-segment-prefetch')
    || headers.has('x-middleware-prefetch') || headers.has('next-hmr-refresh')
    || headers.get('next-test-fetch-priority') === 'low'
    || ['purpose', 'sec-purpose', 'x-moz'].some(name => /\b(?:prefetch|prerender)\b/i.test(headers.get(name) ?? ''))) return false

  const mode = headers.get('sec-fetch-mode')
  const destination = headers.get('sec-fetch-dest')
  if (headers.has('rsc')) {
    // Next sends the router state on navigation and refresh. Explicit full prefetch can
    // share this shape, so hosts must avoid full prefetch on routes covered by the proxy.
    const site = headers.get('sec-fetch-site')
    return headers.get('rsc') === '1' && Boolean(headers.get('next-router-state-tree'))
      && (mode === null || mode === 'cors' || mode === 'same-origin')
      && (destination === null || destination === 'empty')
      && (site === null || site === 'same-origin')
  }

  if (mode !== null && mode !== 'navigate') return false
  if (destination !== null) return destination === 'document'

  // Older browsers still advertise HTML for a document navigation.
  return (headers.get('accept') ?? '').split(',').some(value => {
    const [type, ...params] = value.trim().toLowerCase().split(';')
    return (type === 'text/html' || type === 'application/xhtml+xml')
      && !params.some(param => /^\s*q\s*=\s*0(?:\.0*)?\s*$/.test(param))
  })
}

export function looksLikeNormalizedAppRouterRequest({ method, headers }: NextRequest): boolean {
  // Next-Url survives normalization when the App Router sends it for interception.
  // Fetch Metadata and Accept alone also match ordinary same-origin fetches.
  return method === 'GET' && !headers.has('rsc') && headers.get('next-url')?.startsWith('/') === true
    && headers.get('accept') === '*/*' && headers.get('sec-fetch-mode') === 'cors'
    && headers.get('sec-fetch-dest') === 'empty' && headers.get('sec-fetch-site') === 'same-origin'
}
