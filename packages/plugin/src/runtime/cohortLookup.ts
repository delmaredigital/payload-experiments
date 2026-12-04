import type { Pool } from 'pg'
import type { CohortLookupArgs } from '../db/cohortMembership.js'
import { COHORT_LOOKUP_TIMEOUT_MS, lookupPooledCohorts } from '../db/cohortPool.js'

export type CohortLookup = (args: CohortLookupArgs) => Promise<Set<string>>

export function createPostgresCohortLookup({ pool, schemaName }: { pool: Pool; schemaName?: string }): CohortLookup {
  return async args => args.keys.length && (args.visitorId || args.userId)
    ? lookupPooledCohorts(pool, schemaName, args)
    : new Set()
}

/** Bound host-supplied adapters too. Missing and failed lookups leave all requested keys unknown. */
export async function resolveCohorts(lookup: CohortLookup | undefined, args: CohortLookupArgs): Promise<Map<string, boolean> | undefined> {
  if (!lookup || !args.keys.length) return undefined
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    const deadline = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error('Cohort lookup timed out')), COHORT_LOOKUP_TIMEOUT_MS)
    })
    const members = await Promise.race([Promise.resolve().then(() => lookup(args)), deadline])
    return new Map(args.keys.map(key => [key, members.has(key)]))
  } catch {
    return undefined
  } finally {
    clearTimeout(timer)
  }
}
