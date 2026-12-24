import { readFileSync } from 'node:fs'
import type { Where } from 'payload'

/** The installed Payload's own copy of a bulk operation's query. It is not exported,
 * so tests load the file: they must select documents the way Payload does.
 * Before 3.95.0 Payload passed the query object along without copying it. */
const entry = import.meta.resolve('payload')
const { version } = JSON.parse(readFileSync(new URL('../package.json', entry), 'utf8')) as { version: string }
const [major, minor] = version.split('.').map(Number) as [number, number]
export const payloadCopiesWhere = major > 3 || minor >= 95
export const { cloneWhere } = (payloadCopiesWhere
  ? await import(new URL('database/cloneWhere.js', entry).href)
  : { cloneWhere: (where: Where) => where }) as { cloneWhere: <T extends Where>(where: T) => T }
