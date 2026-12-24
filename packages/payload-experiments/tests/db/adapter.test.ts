import { expect, test } from 'vitest'
import { assertPostgresAdapter, assertReadCommitted, initTransitionTransaction, probeTransactions } from '../../src/db/adapter.js'
import { createFakeExecutor } from '../_fakes/executor.js'
import { fakePayload } from '../_fakes/payload.js'
import { fakeReq } from '../_fakes/req.js'

test('requires the Postgres package marker, rather than the adapter name', () => {
  const payload = fakePayload()
  Object.assign(payload.db, { name: 'postgres', packageName: '@payloadcms/db-sqlite' })
  expect(() => assertPostgresAdapter(payload)).toThrow('requires @payloadcms/db-postgres')
  Object.assign(payload.db, { packageName: '@payloadcms/db-postgres' })
  expect(() => assertPostgresAdapter(payload)).not.toThrow()
  expect(payload.dbCalls).toEqual([])
})

test('shares the borrowed isolation check across requests, until the transaction ends', async () => {
  const executor = createFakeExecutor()
  const payload = fakePayload({ executor, transactions: { begin: 'same-id' } })
  const id = (await payload.db.beginTransaction())!
  const first = fakeReq({ payload, transactionID: id })
  const second = fakeReq({ payload, transactionID: Promise.resolve(id) })
  await Promise.all([assertReadCommitted(first), assertReadCommitted(second)])
  await assertReadCommitted(first)
  expect(executor.calls.map(call => call.text)).toEqual(['SHOW transaction_isolation'])

  await payload.db.rollbackTransaction(id)
  const next = fakeReq({ payload, transactionID: (await payload.db.beginTransaction())! })
  await assertReadCommitted(next)
  expect(executor.calls.map(call => call.text)).toEqual(['SHOW transaction_isolation', 'SHOW transaction_isolation'])
})

test('hooks on a plugin-owned transaction use the isolation it opened with', async () => {
  const executor = createFakeExecutor()
  const req = fakeReq({ payload: fakePayload({ executor }) })
  expect(await initTransitionTransaction(req)).toBe(true)
  await assertReadCommitted(req)
  expect(executor.calls).toEqual([])
})

test.each([null, undefined])('rejects a nullish transaction id (%j)', async id => {
  const payload = fakePayload()
  // Exercise adapters returning undefined despite Payload's declared contract.
  Object.assign(payload.db, { beginTransaction: async () => id })
  await expect(probeTransactions(payload)).rejects.toThrow('transactions are disabled')
  expect(payload.dbCalls).toEqual([])
})

test.each(['transaction-probe', 42])('rolls back transaction %j immediately', async id => {
  const payload = fakePayload({ transactions: { begin: id } })
  await probeTransactions(payload)
  expect(payload.dbCalls).toEqual([{ method: 'beginTransaction', args: [] }, { method: 'rollbackTransaction', args: [id] }])
  expect(payload.db.sessions).toEqual({})
})
