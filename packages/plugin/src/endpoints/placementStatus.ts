import { localeRequest, placementReader } from '../blocks/placementLocale.js'
import { isPublicationStatus, publicationLocale, usesLocalizedPublication } from '../blocks/placementPublication.js'
import { readBody } from './readBody.js'
import type { PayloadRequest } from 'payload'
import type { Arm, DocId, ExperimentKind, Status } from '../types/contracts.js'
import type { EndpointContext, PlacementStatusBody, PlacementStatusResult } from '../types/endpoints.js'
import { safeError } from '../log.js'
import { statusPageContent } from '../db/pageContent.js'
import { normalisePath } from '../runtime/normalisePath.js'
import { puckCollections } from '../options.js'
import { resolvePageCollection } from '../transitions/pageCollection.js'

const error = (status: number, code: string, message: string) => Response.json({ errors: [{ code, message }] }, { status })
const object = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const id = (v: unknown): v is DocId => typeof v === 'string' && !!v.trim() || typeof v === 'number' && Number.isSafeInteger(v)


type Test = { id: DocId; slug: string; name: string; kind: ExperimentKind; status: Status; pageCollection?: string; arms: Arm[];
  decision?: { winnerArm?: string; discardedAt?: string; pagesReleasedAt?: string; holdoutReleasedAt?: string } }

export async function handlePlacementStatus<TUser extends { id: DocId }>(req: PayloadRequest, { options }: EndpointContext<TUser>): Promise<Response> {
  const fallbackLocale = req.fallbackLocale
  let value: unknown
  try { value = await readBody(req) } catch (cause) { return error(cause instanceof RangeError ? 413 : 422, cause instanceof RangeError ? 'body-too-large' : 'invalid-body', 'Enter a valid request body.') }
  if (!object(value) || Object.keys(value).some(key => key !== 'docs' && key !== 'slugs')
    || value.docs !== undefined && !Array.isArray(value.docs) || value.slugs !== undefined && !Array.isArray(value.slugs)) return error(422, 'invalid-body', 'Enter a valid request body.')
  if (((value.docs as unknown[] | undefined)?.length ?? 0) > 100 || ((value.slugs as unknown[] | undefined)?.length ?? 0) > 100) return error(422, 'too-many-ids', 'Choose at most 100 documents and slugs.')
  if ((value.docs as unknown[] | undefined)?.some(doc => !object(doc) || typeof doc.collection !== 'string' || !id(doc.id))
    || (value.slugs as unknown[] | undefined)?.some(slug => typeof slug !== 'string' || !slug || slug.length > 64)) return error(422, 'invalid-body', 'Enter valid documents and slugs.')
  const body = value as PlacementStatusBody
  const registered = new Set([...options.pages?.collections.map(entry => entry.slug) ?? [], ...options.blocks?.collections.map(entry => entry.slug) ?? [], ...puckCollections(options).map(entry => entry.slug)])
  if (body.docs?.some(doc => !registered.has(doc.collection))) return error(422, 'unknown-collection', "That page type isn't set up for tests.")
  const result: PlacementStatusResult = { docs: Object.create(null), slugs: Object.create(null) }
  const wanted = body.slugs ?? []
  const { docs } = await req.payload.find({ collection: 'xp-experiments', req, overrideAccess: false, depth: 0, pagination: false, limit: 0,
    where: !body.docs?.length ? { slug: { in: wanted } } : !wanted.length ? { kind: { equals: 'page' } } : undefined })
  const tests = docs as unknown as Test[]
  const state = wanted.length ? await req.payload.findGlobal({ slug: 'xp-state', req, overrideAccess: false, depth: 0 }) : null
  const retired = Array.isArray(state?.retiredSlugs) ? state.retiredSlugs : []
  const rounds = new Map<string, { arms: Arm[]; rollout: boolean }>()
  for (const test of tests) {
    let arms = test.arms, rollout = false
    if (['running', 'decided', 'archived'].includes(test.status)) {
      const phases = await req.payload.find({ collection: 'xp-phases', req, overrideAccess: false, depth: 0, limit: 1, sort: '-phase', where: { experiment: { equals: test.id } } })
      const latest = phases.docs[0]
      rollout = test.status === 'decided' && latest?.phaseKind === 'rollout' && !latest.endedAt && !test.decision?.holdoutReleasedAt
      if (latest?.phaseKind === 'test') arms = latest.arms as Arm[]
      else if (latest) {
        const frozen = await req.payload.find({ collection: 'xp-phases', req, overrideAccess: false, depth: 0, limit: 1, sort: '-phase', where: { and: [{ experiment: { equals: test.id } }, { phaseKind: { equals: 'test' } }] } })
        arms = frozen.docs[0]?.arms as Arm[] ?? arms
      }
    }
    rounds.set(test.slug, { arms, rollout })
  }
  for (const slug of wanted) {
    const test = tests.find(test => test.slug === slug)
    if (!test) { result.slugs[slug] = retired.includes(slug) ? { deleted: true } : { missing: true }; continue }
    const round = rounds.get(slug)!
    result.slugs[slug] = { name: test.name, status: test.status, kind: test.kind,
      arms: round.arms.map(({ key, kind, label, slot }) => {
        const contentSlot = test.kind === 'block' ? (kind !== 'holdout' && key !== 'holdout' ? key : undefined) : slot
        return { key, label, ...(contentSlot ? { slot: contentSlot } : {}) }
      }),
      ...(test.decision?.winnerArm ? { winnerArm: test.decision.winnerArm } : {}),
      ...(test.decision?.discardedAt ? { discarded: true } : {}), rollout: round.rollout }
  }
  const collections = new Map<string, Awaited<ReturnType<typeof resolvePageCollection>>>()
  const winnerTitles = new Map<string, string | undefined>()
  for (const { collection, id } of body.docs ?? []) {
    // Check document access before the raw path read. A refused read propagates.
    await req.payload.findByID({ collection, id, req, fallbackLocale, overrideAccess: false, depth: 0, draft: false })
    const registration = options.pages?.collections.find(entry => entry.slug === collection)
    const reader = placementReader(req, collection, options)
    const localizedStatus = usesLocalizedPublication(req, collection)
    const readPath = async (viewReq: PayloadRequest) => {
      if (!registration) return null
      const raw = await statusPageContent(viewReq, collection, id)
      const input = localizedStatus && isPublicationStatus(raw?._status) ? 'localized' : 'all-locales'
      const view = { locale: viewReq.locale ?? '', fallbackLocale: viewReq.fallbackLocale ?? false }
      const doc = reader.read(raw, input, view).doc
      return doc ? registration.pathOf(doc) : null
    }
    let pathsByLocale: Record<string, string | null> | undefined
    if (registration && localizedStatus && req.locale === 'all') {
      const paths = await Promise.all(reader.documentViews.map(async view => {
        const viewReq = localeRequest(req, { ...view, fallbackLocale: fallbackLocale ?? view.fallbackLocale })
        const readable = await req.payload.findByID({ collection, id, req: viewReq, fallbackLocale: viewReq.fallbackLocale,
          overrideAccess: false, depth: 0, draft: false, disableErrors: true })
        return [view.locale, readable ? await readPath(viewReq) : null] as const
      }))
      pathsByLocale = Object.fromEntries(paths)
    }
    const path = pathsByLocale ? pathsByLocale[publicationLocale(req) ?? ''] ?? null : await readPath(req)
    const pathKeys = new Set((pathsByLocale ? Object.values(pathsByLocale) : [path]).flatMap(path => path === null ? [] : [normalisePath(path)]))
    const status: PlacementStatusResult['docs'][string] = { path, ...(pathsByLocale ? { pathsByLocale } : {}), tests: [] }
    for (const test of tests) {
      if (test.kind !== 'page' || !pathKeys.size || test.decision?.pagesReleasedAt || test.decision?.discardedAt || test.status === 'archived' && !test.decision?.winnerArm) continue
      const round = rounds.get(test.slug)!
      if (!collections.has(test.slug)) collections.set(test.slug, await resolvePageCollection(req, options, { ...test, arms: round.arms }))
      const testCollection = collections.get(test.slug)
      if (testCollection?.slug !== collection) continue
      const arm = round.arms.find(arm => arm.kind !== 'holdout' && arm.pageTarget && pathKeys.has(normalisePath(arm.pageTarget)))
      if (!arm) continue
      const winner = round.arms.find(arm => arm.key === test.decision?.winnerArm)
      const original = round.arms.find(arm => arm.kind === 'control')
      if (!winnerTitles.has(test.slug)) {
        let title: string | undefined
        try {
          const winnerPage = winner?.pageTarget && registration ? await registration.findByPath(winner.pageTarget, req) : null
          const winnerDoc = winnerPage ? await req.payload.findByID({ collection, id: winnerPage.id, req, overrideAccess: false, depth: 0, draft: false, disableErrors: true }) : null
          const titleField = req.payload.config.collections.find(entry => entry.slug === collection)?.admin.useAsTitle ?? 'title'
          if (winnerDoc) title = String(winnerDoc[titleField] ?? winnerDoc.id)
        } catch (cause) { req.payload.logger.error({ err: safeError(cause), experimentId: test.id }, 'Experiment winner title lookup failed') }
        winnerTitles.set(test.slug, title)
      }
      const winnerTitle = winnerTitles.get(test.slug)
      status.tests.push({ slug: test.slug, name: test.name, status: test.status, role: arm.kind === 'control' ? 'original' : 'version',
        armLabel: arm.label, controlLabel: original?.label, winner: ['decided', 'archived'].includes(test.status) && winner?.key === arm.key,
        ...(winner ? { winnerLabel: winner.label, winnerPath: winner.pageTarget } : {}), ...(winnerTitle ? { winnerTitle } : {}),
        ...(original?.pageTarget ? { originalPath: normalisePath(original.pageTarget) } : {}), rollout: round.rollout, pagesReleased: false })
    }
    result.docs[`${collection}:${id}`] = status
  }
  return Response.json(result, { headers: { 'Cache-Control': 'no-store' } })
}
