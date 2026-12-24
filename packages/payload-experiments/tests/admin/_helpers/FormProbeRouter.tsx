import React, { type ReactNode } from 'react'
import { RouterAdapterContext, type RouterAdapterContextValue } from '@payloadcms/ui'

const context: RouterAdapterContextValue = {
  Link: ({ children, href }) => <a href={href}>{children}</a>,
  params: {},
  pathname: '/admin',
  router: { back() {}, push() {}, refresh() {}, replace() {} },
  searchParams: new URLSearchParams(),
}

export function FormProbeRouter({ children }: { children: ReactNode }) {
  return <RouterAdapterContext.Provider value={context}>{children}</RouterAdapterContext.Provider>
}
