import type { Where } from 'payload'

/** The installed Payload's own copy of a bulk operation's query. It is not exported,
 * so tests load the file: they must select documents the way Payload does. */
export const { cloneWhere } = await import(new URL('database/cloneWhere.js', import.meta.resolve('payload')).href) as
  { cloneWhere: <T extends Where>(where: T) => T }
