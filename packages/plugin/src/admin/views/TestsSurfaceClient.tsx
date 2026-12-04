'use client'
import { useLocale, useStepNav } from '@payloadcms/ui'
import { useCallback, useState } from 'react'
import { TestsSurface as Surface } from '../surface/TestsSurface.js'
import { XpStepNavContext, type StepNavItem } from '../surface/useXpStepNav.js'
import type { TestsSurfaceProps } from '../../types/surface.js'

/** Payload context stays at the admin entry; the mountable surface stays neutral. */
export function TestsSurface(props: TestsSurfaceProps) {
  const locale = useLocale()
  const { setStepNav } = useStepNav()
  // Each screen starts with its own shell crumbs until it publishes step nav.
  return <ScreenStepNav key={`${props.route}/${props.id ?? ''}`} {...props}
    contentLocale={locale?.code} publishToPayload={setStepNav} />
}

function ScreenStepNav({ publishToPayload, ...props }: TestsSurfaceProps & { publishToPayload: (items: StepNavItem[]) => void }) {
  const [items, setItems] = useState<StepNavItem[]>([])
  const setStepNav = useCallback((next: StepNavItem[]) => {
    setItems(next)
    publishToPayload(next)
  }, [publishToPayload])
  return <XpStepNavContext value={{ route: props.route, items, setStepNav }}>
    <Surface {...props} />
  </XpStepNavContext>
}
