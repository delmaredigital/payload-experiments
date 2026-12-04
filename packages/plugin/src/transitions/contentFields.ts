import type { Block, Field, SanitizedConfig } from 'payload'

export { resolveContentBlocks as contentBlocks } from '../payloadCompat.js'
import { resolveContentBlocks as contentBlocks } from '../payloadCompat.js'

/** Any localized data makes a full-document publish unsafe when rebuilding host documents. */
export function hasLocalizedFields(fields: Field[], config: Pick<SanitizedConfig, 'localization' | 'blocks'>, seen = new Set<Field>()): boolean {
  if (!config.localization) return false
  const blocks: Block[] = config.blocks ?? []
  return fields.some(field => {
    if (seen.has(field)) return false
    seen.add(field)
    try {
      if ('localized' in field && field.localized) return true
      if ('tabs' in field && field.tabs.some(tab => tab.localized || hasLocalizedFields(tab.fields, config, seen))) return true
      if ('fields' in field && hasLocalizedFields(field.fields, config, seen)) return true
      return field.type === 'blocks' && contentBlocks(field, blocks)
        .some(block => hasLocalizedFields(block.fields, config, seen))
    } finally { seen.delete(field) }
  })
}
