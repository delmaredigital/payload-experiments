import { NextRequest } from 'next/server.js'

function webUrl(value: string | null): URL | null {
  if (!value) return null
  try {
    const url = new URL(value)
    return (url.protocol === 'http:' || url.protocol === 'https:') && !url.username && !url.password ? url : null
  } catch { return null }
}

export function publicEventOrigin(value: string | undefined): string | undefined {
  const url = webUrl(value ?? null)
  if (url && url.href === `${url.origin}/`) return url.origin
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
  // A configured public origin also bounds which referrers can supply targeting context.
  const source = allowed && page && (publicOrigin ? page.origin === publicOrigin : site === 'same-origin')
    ? new NextRequest(page, { headers: request.headers }) : null
  return { allowed, source }
}
