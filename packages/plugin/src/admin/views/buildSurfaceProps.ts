import { placementLanguageNames } from '../../blocks/placementLanguages.js'
import type { AdminViewServerProps, PayloadRequest } from 'payload'
import { serializeAttributeKeys, serializeFlagPoints, serializeMetricSources } from '../../collections/serialize.js'
import { serializePageCollections } from '../pageCollections.js'
import { collectionLabel as resolveLabel } from '../../collections/labels.js'
import { blockPageSlugs, puckCollections } from '../../options.js'
import { xpOptionsFromReq } from '../../options/fromReq.js'
import type { ExperimentsAccess } from '../../types/contracts.js'
import type { FlagDefault } from '../../types/manifest.js'
import type { BlockPageCollection, TestsRoute, TestsSurfaceProps } from '../../types/surface.js'
import { routeAccess } from './access.model.js'

export async function buildSurfaceProps({ req, route, id, searchParams }: {
  req: PayloadRequest; route: TestsRoute; id?: string; searchParams: AdminViewServerProps['searchParams']
}): Promise<TestsSurfaceProps | null> {
  if (!req.user) return null
  const adminRoute = req.payload.config.routes.admin
  const options = xpOptionsFromReq(req)
  async function permits(access: ExperimentsAccess): Promise<boolean> {
    try { return await access({ req }) === true } catch { return false }
  }
  const canManage = await permits(options.access.manage)
  const isAdmin = options.access.admin ? await permits(options.access.admin) : false
  const canReadResults = options.access.readResults ? await permits(options.access.readResults) : canManage
  if (routeAccess({ route, hasUser: true, canManage, canReadResults }) !== 'ok') {
    return null
  }

  const flagPoints = serializeFlagPoints(options)
  // xp-state is manager-readable only. Results-only readers do not edit settings.
  if (canManage && flagPoints.length) {
    const state = await req.payload.findGlobal({ slug: 'xp-state', req, overrideAccess: false, depth: 0 })
    const defaults = state.flagDefaults as Record<string, FlagDefault> | undefined
    for (const point of flagPoints) point.effectiveDefaults = defaults?.[point.id]?.params ?? point.defaultParams
  }
  const blockPageCollections = route === 'new' && canManage ? blockPageSlugs(options).map((slug): BlockPageCollection => {
    const config = req.payload.config.collections.find(item => item.slug === slug)
    const block = options.blocks?.collections.find(entry => entry.slug === slug)
    const puck = options.puck?.enabled && puckCollections(options).some(entry => entry.slug === slug)
    const editors: BlockPageCollection['editors'] = block ? ['blocks'] : []
    if (puck && (!block || block.appliesTo)) editors.push('puck')
    return { slug, label: resolveLabel(config?.labels.plural, slug, req), editors }
  }) : []
  const descriptions = options.admin?.descriptions
  const returnToTest = (await searchParams)?.return
  return {
    ...(typeof returnToTest === 'string' && /^[\w-]+$/.test(returnToTest) ? { returnToTest } : {}),
    route, ...(id === undefined ? {} : { id }), adminRoute, apiRoute: req.payload.config.routes.api,
    ...(options.timeZone ? { timeZone: options.timeZone } : {}),
    ...(req.payload.config.localization ? { contentLanguageLabels: placementLanguageNames(req, req.payload.config.localization.localeCodes) } : {}),
    canManage, canReadResults, isAdmin, flagPoints, ...(blockPageCollections.length ? { blockPageCollections } : {}),
    pageCollections: serializePageCollections(options.pages?.collections ?? [], req),
    collectionTitles: Object.fromEntries(req.payload.config.collections.flatMap(collection => {
      const title = collection.admin.useAsTitle
      return title && title !== 'id' ? [[collection.slug, title]] : []
    })),
    userId: req.user.id, userCollection: req.payload.config.admin.user,
    attributeKeys: serializeAttributeKeys(options), metricSources: serializeMetricSources(options),
    ...(descriptions ? { admin: { descriptions: { ...descriptions } } } : {}),
  }
}
