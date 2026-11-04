import { createPayloadRequest, type Block, type Field, type Payload } from 'payload'

/** Payload 3 createLocalReq(options, payload) -> Payload 4 createPayloadRequest({ ...options, payload }).
 * Differs from 3.90 for `user: null` with a user on `options.req`: 4.0 runs anonymous, 3.90 kept the req's user. */
export function createLocalReq(options: Omit<Parameters<typeof createPayloadRequest>[0], 'payload'>, payload: Payload) {
  return createPayloadRequest({ ...options, payload })
}

/** Payload 3 blockReferences + inline blocks -> Payload 4 blocks with inline definitions or slug references. */
export function resolveContentBlocks(field: Extract<Field, { type: 'blocks' }>, blocks: Block[] = []): Block[] {
  return field.blocks.map(reference => {
    if (typeof reference !== 'string') return reference
    const block = blocks.find(block => block.slug === reference)
    if (!block) throw new Error('This page has an unavailable block; update it by hand.')
    return block
  })
}
