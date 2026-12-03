'use client'

import { useStepNav } from '@payloadcms/ui'
import { useEffect } from 'react'

export function useXpStepNav(items: { label: string; url?: string }[]): void {
  const { setStepNav } = useStepNav()
  // Callers can pass inline crumbs without resetting Payload's provider on every render.
  const crumbs = JSON.stringify(items)
  useEffect(() => { setStepNav(JSON.parse(crumbs)) }, [crumbs, setStepNav])
}
