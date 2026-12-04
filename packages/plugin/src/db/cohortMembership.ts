import type { Executor } from './pgExecutor.js'
import { COLUMNS, TABLES } from './names.js'
import { qualifiedTable, quoteIdentifier as q } from './sql.js'

export type CohortLookupArgs = { keys: string[]; visitorId?: string; userId?: string }

/** CTEs usable in a query or a correlated LATERAL subquery. The two inputs are
 * trusted SQL expressions, normally bind parameters or typed input columns. */
export function cohortIdentitySet(exec: Partial<Executor>, visitor: string, user: string): string {
  const identities = qualifiedTable(exec, TABLES.identities)
  const i = COLUMNS.identities
  return `me AS (
    SELECT (${visitor})::text AS id WHERE (${visitor})::text IS NOT NULL
    UNION SELECT (${user})::text WHERE (${user})::text IS NOT NULL
    UNION SELECT ${q(i.userId)} FROM ${identities} WHERE ${q(i.anonymousId)} = (${visitor})::text
  ), ids AS (
    SELECT id FROM me
    UNION SELECT ${q(i.anonymousId)} FROM ${identities} WHERE ${q(i.userId)} IN (SELECT id FROM me)
  )`
}

export function cohortMembershipQuery(exec: Partial<Executor>, keys = '$1', visitor = '$2', user = '$3'): string {
  const members = qualifiedTable(exec, TABLES.cohortMembers)
  const { cohortKey, unitId, exitedAt } = COLUMNS.cohortMembers
  // Any current member among the person's linked IDs counts, even if other IDs saw a different arm.
  return `WITH ${cohortIdentitySet(exec, visitor, user)}
    SELECT DISTINCT ${q(cohortKey)} FROM ${members}
    WHERE ${q(cohortKey)} = ANY(${keys}::text[]) AND ${q(unitId)} IN (SELECT id FROM ids) AND ${q(exitedAt)} IS NULL`
}

export async function lookupCohortMembership(exec: Executor, { keys, visitorId, userId }: CohortLookupArgs): Promise<Set<string>> {
  const { rows } = await exec.query<{ cohort_key: string }>(cohortMembershipQuery(exec), [keys, visitorId ?? null, userId ?? null])
  return new Set(rows.map(row => row.cohort_key))
}
