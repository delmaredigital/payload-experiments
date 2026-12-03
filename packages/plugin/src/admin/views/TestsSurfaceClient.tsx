'use client'
import { useLocale, useStepNav } from '@payloadcms/ui'
import { TestsSurface as Surface } from '../surface/TestsSurface.js'
import { XpStepNavContext } from '../surface/useXpStepNav.js'
import type { TestsSurfaceProps } from '../../types/surface.js'

/** Payload context stays at the admin entry; the mountable surface stays neutral. */
export function TestsSurface(props: TestsSurfaceProps) {
  const locale = useLocale()
  const { setStepNav, stepNav } = useStepNav()
  const items = stepNav?.flatMap(({ label, url }) => typeof label === 'string' ? [{ label, url }] : []) ?? []
  return <XpStepNavContext value={{ route: props.route, items, setStepNav }}>
    <Surface {...props} contentLocale={locale?.code} />
  </XpStepNavContext>
}
