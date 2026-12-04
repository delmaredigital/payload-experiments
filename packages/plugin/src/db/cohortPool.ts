import type { Pool } from 'pg'
import type { Payload } from 'payload'
import { lookupCohortMembership, type CohortLookupArgs } from './cohortMembership.js'
import { withStatementTimeout } from './pgExecutor.js'

export const COHORT_LOOKUP_TIMEOUT_MS = 200

export function lookupPooledCohorts(pool: Pool, schemaName: string | undefined, args: CohortLookupArgs): Promise<Set<string>> {
  // The real-time deadline also covers pool acquisition and returns late connections safely.
  return withStatementTimeout(pool, 150, exec => {
    const scoped = { ...exec, schemaName }
    return lookupCohortMembership(scoped, args)
  }, Date.now() + COHORT_LOOKUP_TIMEOUT_MS)
}

export function payloadCohortPool(payload: Payload): { pool: Pool; schemaName?: string } | undefined {
  // §0.5 cohorts: cohort lookup (design 2026-12-04 §8), using the adapter's pool directly.
  const db = payload.db as { pool?: Pool; schemaName?: string } | undefined
  return db?.pool ? { pool: db.pool, schemaName: db.schemaName } : undefined
}
