import type { Executor } from './pgExecutor.js'

/** Quote schema/table/column identifiers; data values still use parameters. */
export const quoteIdentifier = (name: string): string => `"${name.replaceAll('"', '""')}"`

/** Preserve the schema carried by the request's executor for raw plugin SQL. */
export function qualifiedTable({ schemaName }: Partial<Executor>, name: string): string {
  return `${schemaName ? `${quoteIdentifier(schemaName)}.` : ''}${quoteIdentifier(name)}`
}
