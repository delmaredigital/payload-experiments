import type { PayloadRequest, SanitizedCollectionConfig } from 'payload'
import { isObject } from './model.js'

export function usesLocalizedPublication(req: PayloadRequest, collection: string, config?: SanitizedCollectionConfig): boolean {
  const versions = (config ?? req.payload.config.collections?.find(entry => entry.slug === collection))?.versions
  return Boolean(req.payload.config.localization && versions && versions.drafts && versions.drafts.localizeStatus)
}

export type PublicationStatus = 'published' | 'draft'
export type PublicationFlags = { draft?: boolean; restore?: boolean; publishAllLocales?: boolean; unpublishAllLocales?: boolean }

export function isPublicationStatus(value: unknown): value is PublicationStatus {
  return value === 'published' || value === 'draft'
}

export function allLocalesStatus(req: PayloadRequest, flags: PublicationFlags | undefined, status: unknown, operation: 'create' | 'update'): PublicationStatus | undefined {
  if (flags?.unpublishAllLocales && status === 'draft') return 'draft'
  // Payload 4's create operation omits locale from the default calculation.
  // For localized drafts, only a non-draft locale=all update defaults to Publish All.
  const publishAll = flags?.publishAllLocales ?? (operation === 'update' && req.locale === 'all')
  if (!flags?.draft && publishAll && status === 'published') return 'published'
}

export function publicationStatusInLocale(doc: Record<string, unknown> | null | undefined, locale: string): PublicationStatus | undefined {
  const status = isObject(doc?._status) ? doc._status[locale] : undefined
  return isPublicationStatus(status) ? status : undefined
}

export function publishedInLocale(doc: Record<string, unknown> | null | undefined, locale: string): boolean {
  return publicationStatusInLocale(doc, locale) === 'published'
}

export function hasPublishedLocale(doc: Record<string, unknown>): boolean {
  return isObject(doc._status) && Object.keys(doc._status).some(locale => publishedInLocale(doc, locale))
}

/** The locale of a single-document read. All-locale callers can choose an explicit view. */
export function publicationLocale(req: PayloadRequest): string | undefined {
  return req.locale && req.locale !== 'all' ? req.locale
    : req.payload.config.localization ? req.payload.config.localization.defaultLocale : undefined
}

/** Local API reads can already have projected the status to the selected locale. */
export function pagePublicationStatus(doc: Record<string, unknown> | null | undefined, locale?: string): PublicationStatus | undefined {
  const status = doc?._status
  return isPublicationStatus(status) ? status : locale ? publicationStatusInLocale(doc, locale) : undefined
}
