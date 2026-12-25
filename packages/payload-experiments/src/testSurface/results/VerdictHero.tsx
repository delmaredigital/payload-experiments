'use client'
import type { ReactNode } from 'react'
import type { VerdictCardModel } from './results.model.js'

export interface VerdictHeroProps { model: VerdictCardModel; power?: string | null; collecting?: string | null; sinceShipping?: string | null; meta?: ReactNode; recommendation?: string | null }
import './results.css'

export function VerdictHero({ model, power, collecting, sinceShipping, meta, recommendation }: VerdictHeroProps) {
  const heading = 'title' in model ? model.title : model.headline
  return <section className="xp-verdict-hero">
    {/* The after-shipping headlines already start with "Since shipping …". */}
    {sinceShipping && !heading.startsWith(sinceShipping) ? <p className="xp-since-shipping">{sinceShipping}</p> : null}
    <h2>{heading}</h2>
    {'finding' in model && model.finding ? <p>{model.finding}</p> : null}
    {model.detail ? <p>{model.detail}</p> : null}
    {'guardrailLine' in model && model.guardrailLine ? <p>{model.guardrailLine}</p> : null}
    {!('title' in model) && collecting ? <p className="xp-collecting">{collecting}</p> : null}
    {recommendation ? <p className="xp-recommendation">{recommendation}</p> : null}
    {!('title' in model) && power ? <p className="xp-power">{power}</p> : null}
    <div className="xp-verdict-meta">{meta}</div>
  </section>
}
