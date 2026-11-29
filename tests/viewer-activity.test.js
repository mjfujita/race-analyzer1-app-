import test from 'node:test'
import assert from 'node:assert/strict'
import { createCompanionHandler, createCompanionService } from '../server/companion.js'
import { createSupabaseObjectStore } from '../server/supabaseStore.js'
import { memoryStore, request } from './fixtures/companion.js'

const ownerId = 'viewer-owner'
const companionToken = 'collector-secret-0123456789012345'
const path = `${ownerId}/v1/viewer-activity.json`
function fixture() {
  let clock = Date.parse('2026-11-29T10:00:00Z')
  const store = memoryStore()
  const service = createCompanionService({ store, ownerId, now: () => clock })
  const handler = createCompanionHandler({
    service, ownerId, companionToken,
    authenticateUser: async token => token === 'owner-token' ? { id: ownerId } : token === 'other-token' ? { id: 'other' } : null,
  })
  return { store, service, handler, advance: amount => { clock += amount } }
}

test('a viewer-marked authorized read renews one bounded owner activity object', async () => {
  const { handler, store, service, advance } = fixture()
  assert.equal((await service.getViewerActivity()).active, false)
  const first = await request(handler, { headers: { 'x-race-viewer': '1' } })
  assert.equal(first.status, 200)
  assert.equal(first.body.viewerActivity.state, 'active')
  assert.equal((await service.getViewerActivity()).active, true)
  assert.equal(store.files.size, 1)
  const originalExpiry = store.files.get(path).expiresAt
  advance(60_000)
  await request(handler, { headers: { 'x-race-viewer': '1' } })
  assert.equal(store.files.size, 1)
  assert.ok(store.files.get(path).expiresAt > originalExpiry)
  advance(119_999)
  assert.equal((await service.getViewerActivity()).active, true)
  advance(1)
  assert.equal((await service.getViewerActivity()).active, false)
})

test('ordinary API reads and worker polling never extend viewer activity', async () => {
  const { handler, store, service, advance } = fixture()
  assert.equal((await request(handler)).status, 200)
  assert.equal(store.files.size, 0)
  await request(handler, { headers: { 'x-race-viewer': '1' } })
  const expiry = store.files.get(path).expiresAt
  advance(60_000)
  const result = await request(handler, { method: 'POST', token: companionToken, body: { action: 'viewer-activity' } })
  assert.equal(result.status, 200)
  assert.equal(result.body.active, true)
  assert.equal(store.files.get(path).expiresAt, expiry)
  advance(60_001)
  assert.equal((await service.getViewerActivity()).active, false)
})

test('another still-open viewer keeps the shared activity valid after the first stops renewing', async () => {
  const { handler, service, advance, store } = fixture()
  await request(handler, { headers: { 'x-race-viewer': '1' } })
  advance(90_000)
  await request(handler, { headers: { 'x-race-viewer': '1' } })
  advance(90_000)
  assert.equal((await service.getViewerActivity()).active, true)
  assert.equal(store.files.size, 1)
  advance(30_000)
  assert.equal((await service.getViewerActivity()).active, false)
})

test('unauthenticated, foreign-owner, cross-origin, and malformed reads cannot renew activity', async () => {
  const { handler, store } = fixture()
  for (const token of [null, 'invalid-token', 'other-token', companionToken]) {
    const response = await request(handler, { token, headers: { 'x-race-viewer': '1' } })
    assert.ok([401, 403].includes(response.status))
  }
  assert.equal((await request(handler, {
    headers: { 'x-race-viewer': '1', 'sec-fetch-site': 'cross-site' },
  })).status, 403)
  assert.equal((await request(handler, {
    headers: { 'x-race-viewer': '1', host: 'app.test', origin: 'https://other.test' },
  })).status, 403)
  assert.equal((await request(handler, {
    query: { unknown: '1' }, headers: { 'x-race-viewer': '1' },
  })).status, 400)
  assert.equal(store.files.size, 0)
})

test('only the collector can poll activity and it cannot choose another owner or renew it', async () => {
  const { handler, store } = fixture()
  assert.equal((await request(handler, {
    method: 'POST', body: { action: 'viewer-activity' },
  })).status, 403)
  assert.equal((await request(handler, {
    method: 'POST', token: companionToken, body: { action: 'viewer-activity', ownerId: 'other' },
  })).status, 400)
  const result = await request(handler, {
    method: 'POST', token: companionToken, body: { action: 'viewer-activity' },
  })
  assert.equal(result.status, 200)
  assert.deepEqual(result.body, { active: false, expiresAt: null })
  assert.equal(store.files.size, 0)
})

test('activity failure preserves readable race data and exposes a safe pause reason', async () => {
  const { handler, store } = fixture()
  store.putViewerActivity = async () => { throw new Error('private storage diagnostic') }
  const result = await request(handler, { headers: { 'x-race-viewer': '1' } })
  assert.equal(result.status, 200)
  assert.ok(result.body.availableRaces)
  assert.equal(result.body.viewerActivity.state, 'unavailable')
  assert.equal(result.body.viewerActivity.active, false)
  assert.ok(!JSON.stringify(result.body).includes('private storage'))
})

test('a foreign or malformed stored lease can never activate collection', async () => {
  const { store, service } = fixture()
  await service.renewViewerActivity()
  const valid = structuredClone(store.files.get(path))
  for (const value of [
    { ...valid, ownerId: 'other' },
    { ...valid, schemaVersion: 2 },
    { ...valid, expiresAt: 'invalid' },
    { ...valid, expiresAt: '2027-01-01T00:00:00Z' },
  ]) {
    store.files.set(path, value)
    assert.equal((await service.getViewerActivity()).active, false)
  }
})

test('mutable storage writes are restricted to the bounded activity path', async () => {
  const calls = []
  const adapter = createSupabaseObjectStore({
    storage: { from: () => ({ async upload(...args) { calls.push(args); return { error: null } } }) },
  })
  await adapter.putViewerActivity(path, { active: true })
  assert.equal(calls.length, 1)
  assert.equal(calls[0][2].upsert, true)
  for (const invalid of ['other/v1/races/record.json', '../viewer-activity.json', '/viewer-activity.json']) {
    await assert.rejects(adapter.putViewerActivity(invalid, {}))
  }
  assert.equal(calls.length, 1)
})
