import { NextRequest } from 'next/server.js'

function webUrl(value: string | null): URL | null {
  if (!value) return null
  try {
    const url = new URL(value)
    return (url.protocol === 'http:' || url.protocol === 'https:') && !url.username && !url.password ? url : null
  } catch { return null }
}

export function publicEventOrigin(value: string | undefined): string | undefined {
  if (typeof value === 'string' && /^https?:\/\/[^/?#\\\s]+\/?$/i.test(value)) return webUrl(value)?.origin
}

function browserRequestOrigin(request: NextRequest): string {
  // Next can construct the URL from its listener address behind a reverse proxy.
  // Use the forwarded authority only to recover page context after Fetch Metadata passed.
  const host = request.headers.get('x-forwarded-host') ?? request.headers.get('host')
  const protocol = request.headers.get('x-forwarded-proto') ?? request.nextUrl.protocol.slice(0, -1)
  if (host && /^[^\s,/?#@\\]+$/.test(host) && (protocol === 'http' || protocol === 'https')) {
    const origin = publicEventOrigin(`${protocol}://${host}`)
    if (origin) return origin
  }
  return request.nextUrl.origin
}

/** Fetch Metadata wins. For older clients, use only the deployment's configured origin. */
export function eventRequestContext(request: NextRequest, publicOrigin: string | undefined): { allowed: boolean; source: NextRequest | null } {
  const site = request.headers.get('sec-fetch-site')
  const origin = request.headers.get('origin')
  const referrer = request.headers.get('referer')
  const page = webUrl(referrer)
  // Same-site can include siblings. None describes direct navigation, not a page beacon.
  const allowed = site !== null ? site === 'same-origin'
    : origin !== null ? origin === publicOrigin
    : referrer === null || (page !== null && page.origin === publicOrigin)
  const pageOrigin = site === 'same-origin' ? browserRequestOrigin(request) : publicOrigin
  const senderOrigin = publicEventOrigin(origin ?? undefined)
  const source = allowed && page && page.origin === pageOrigin && (!senderOrigin || senderOrigin === pageOrigin)
    ? new NextRequest(page, { headers: request.headers }) : null
  return { allowed, source }
}
