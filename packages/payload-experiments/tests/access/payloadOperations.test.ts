import { expect, test } from 'vitest'
import { collectionOperations, globalOperations, payloadOperations } from './payloadOperations.js'

test('Payload default access operation sets are visible when the dependency changes', async () => {
  const defaults = await payloadOperations()
  // Payload 4.0.0-beta.15 defaults: readVersions and validate join the 3.90.2 set.
  expect(defaults.collectionOperations.sort()).toEqual(['create', 'delete', 'read', 'readVersions', 'unlock', 'update', 'validate'])
  expect(defaults.globalOperations.sort()).toEqual(['read', 'readVersions', 'update', 'validate'])
})

test('access operation lists cover every operation Payload defaults', async () => {
  const defaults = await payloadOperations()
  const missingCollection = defaults.collectionOperations.filter(operation => !(collectionOperations as readonly string[]).includes(operation))
  const missingGlobal = defaults.globalOperations.filter(operation => !(globalOperations as readonly string[]).includes(operation))
  expect(missingCollection, `Collection access list is missing Payload operations: ${missingCollection.join(', ')}`).toEqual([])
  expect(missingGlobal, `Global access list is missing Payload operations: ${missingGlobal.join(', ')}`).toEqual([])
})
