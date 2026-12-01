'use client'

import { useEffect } from 'react'

/** Focus and visibility can both fire when returning to a tab. */
export function useOnTestReturn(onReturn: () => void, enabled = true) {
  useEffect(() => {
    if (!enabled) return
    let lastReturn = -Infinity
    const refresh = () => {
      if (document.visibilityState !== 'visible' || Date.now() - lastReturn < 100) return
      lastReturn = Date.now()
      onReturn()
    }
    const restored = (event: PageTransitionEvent) => { if (event.persisted) refresh() }
    window.addEventListener('focus', refresh)
    window.addEventListener('pageshow', restored)
    document.addEventListener('visibilitychange', refresh)
    return () => {
      window.removeEventListener('focus', refresh)
      window.removeEventListener('pageshow', restored)
      document.removeEventListener('visibilitychange', refresh)
    }
  }, [enabled, onReturn])
}
