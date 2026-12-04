import type { Executor } from './pgExecutor.js'
import { COLUMNS, TABLES } from './names.js'
import { qualifiedTable, quoteIdentifier as q } from './sql.js'

/** CTEs usable in a query or a correlated LATERAL subquery. The two inputs are
 * trusted SQL expressions, normally bind parameters or typed input columns. */
export function cohortIdentitySet(exec: Executor, visitor: string, user: string): string {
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
