'use client'
import type { ReadinessCaveat } from './readiness.model.js'

/** Notes that don't block starting, shown in the section they concern. */
export function Caveats({ caveats }: { caveats: readonly ReadinessCaveat[] }) {
  return <>{caveats.map(({ key, sentence, href, emphasized }) => <p key={key} className={emphasized ? 'xp-readiness__warning' : undefined}>
    {emphasized ? <span aria-hidden="true">⚠ </span> : null}{href ? <a href={href}>{sentence}</a> : sentence}
  </p>)}</>
}
