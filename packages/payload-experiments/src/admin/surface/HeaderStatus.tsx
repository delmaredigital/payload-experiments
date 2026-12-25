'use client'

import type { ReactNode } from 'react'

/** The kind and status as plain gray text ("Page block · Running") under every test header, setup and
 * results alike; only Paused and Needs attention keep their badge. One separator with even spacing on
 * both sides; it is decoration, so screen readers skip it. The pair wraps as one unit. */
export function HeaderStatus({ kind, children }: { kind?: string; children?: ReactNode }) {
  return <span className="xp-results-status">
    {kind ? <span className="xp-tests-kind">{kind}</span> : null}
    {kind && children ? <span className="xp-results-status-separator" aria-hidden="true">·</span> : null}
    {children}
  </span>
}
