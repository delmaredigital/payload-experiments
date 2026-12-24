import type { SectionId } from '../contracts.js'

/** Open disclosures before scrolling, then give keyboard users a meaningful landing. */
export function jumpToSection(section: SectionId, arm?: string, rule?: number, owner = document) {
  const target = owner.getElementById(`section-${section}`)
  if (target instanceof HTMLDetailsElement) target.open = true
  const row = rule !== undefined ? owner.getElementById(`xp-targeting-${rule}`) : arm ? owner.getElementById(`xp-version-${arm}`) : null
  ;(row ?? target)?.scrollIntoView?.({ block: 'start' })
  ;(row ?? owner.getElementById(`title-${section}`))?.focus({ preventScroll: true })
}
