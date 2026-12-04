import type { SerializedAttributeKeys, SerializedFlagPoint, SerializedMetricSource } from './admin.js'

export type TestsRoute = 'home' | 'new' | 'test' | 'results' | 'goals' | 'goalNew' | 'goal'
export type BlockPageCollection = { slug: string; label: string; editors: Array<'puck' | 'blocks'> }
export interface TestsSurfaceProps {
  route: TestsRoute
  id?: string
  returnToTest?: string
  adminRoute: string
  apiRoute: string
  timeZone?: string
  contentLanguageLabels?: string[]
  contentLocale?: string
  collectionTitles?: Record<string, string>
  userId?: string | number
  userCollection?: string
  isAdmin: boolean
  blockPageCollections?: BlockPageCollection[]
  pageCollections?: Array<{ slug: string; label: string; contentChecks: boolean; copyEnabled?: true; copyHint?: string; copyUrl?: string; copyLabel?: string }>
  canManage: boolean
  canReadResults: boolean
  flagPoints: SerializedFlagPoint[]
  attributeKeys: SerializedAttributeKeys
  metricSources: SerializedMetricSource[]
  admin?: { descriptions?: { page?: string; block?: string; document?: string; setting?: string } }
}
