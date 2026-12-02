import { NextRequest } from 'next/server.js'

/** Use the browser's request metadata to keep beacons on the receiving origin. */
export function isSameOriginEventRequest(request: NextRequest, source: NextRequest | null): boolean {
  const site = request.headers.get('sec-fetch-site')
  const origin = request.headers.get('origin')
  if (site !== null && site !== 'same-origin') return false
  if (origin !== null && origin !== 'null' && origin !== request.nextUrl.origin) return false
  if (site === 'same-origin' || origin === request.nextUrl.origin) return true
  return origin === null && source !== null
}

/** Browser beacons carry their page URL in Referer. It supplies targeting context only. */
export function sourceRequest(request: NextRequest): NextRequest | null {
  const referrer = request.headers.get('referer')
  if (!referrer) return null
  try {
    const url = new URL(referrer)
    if (url.origin !== request.nextUrl.origin) return null
    return new NextRequest(url, { headers: request.headers })
  } catch { return null }
}
