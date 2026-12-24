'use client'

import { createContext, useContext, useEffect } from 'react'
import type { TestsRoute } from '../../types/surface.js'

export type StepNavItem = { label: string; url?: string }

export const XpStepNavContext = createContext<{
  route: TestsRoute
  items: StepNavItem[]
  setStepNav: (items: StepNavItem[]) => void
} | undefined>(undefined)

export function useXpStepNav(items: StepNavItem[]): void {
  const setStepNav = useContext(XpStepNavContext)?.setStepNav
  // Callers can pass inline crumbs without resetting Payload's provider on every render.
  const crumbs = JSON.stringify(items)
  useEffect(() => { setStepNav?.(JSON.parse(crumbs)) }, [crumbs, setStepNav])
}
