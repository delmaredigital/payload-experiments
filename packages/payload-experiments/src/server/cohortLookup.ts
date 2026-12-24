import type { Payload } from 'payload'
import type { CohortLookupArgs } from '../db/cohortMembership.js'
import { payloadCohortPool } from '../db/cohortPool.js'
import { createPostgresCohortLookup, resolveCohorts } from '../runtime/cohortLookup.js'

export function resolveServerCohorts(payload: Payload | undefined, args: CohortLookupArgs) {
  if (!args.keys.length) return undefined
  const options = payload && payloadCohortPool(payload)
  return options ? resolveCohorts(createPostgresCohortLookup(options), args) : undefined
}
