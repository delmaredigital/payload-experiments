import { safeError } from '../log.js'
import type { CollectionBeforeChangeHook } from 'payload'

/** The baseline capture is also best effort and must return incoming save data. */
export function neverThrowBefore(name: string, hook: CollectionBeforeChangeHook): CollectionBeforeChangeHook {
  return async args => {
    try { return await hook(args) }
    catch (error) {
      console.error(`[payload-experiments] ${name} failed; the document was saved without it`, safeError(error))
      return args.data
    }
  }
}
