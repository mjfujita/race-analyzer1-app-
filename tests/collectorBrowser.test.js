import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { runCollectorBrowser, saveJson } from '../collector/run.mjs'

test('an unopened site exits without launching a browser or changing pending data', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'collector-idle-'))
  const state = { pendingFullSync: true, completed: { saved: true } }
  const before = structuredClone(state)
  try {
    await saveJson(join(directory, 'status.json'), { lastFullSyncAt: '2026-11-28T00:00:00Z' })
    const config = { onlyWhenOpen: true, stateDir: directory, output: directory }
    for (let run = 0; run < 2; run++) {
      await runCollectorBrowser(config, { mode: 'daemon' }, state, {
        checkActivity: async () => ({ active: false }),
        launch: async () => assert.fail('an inactive site must never launch Chromium'),
        runCycle: async () => assert.fail('an inactive site must never run the pipeline'),
      })
    }
    const status = JSON.parse(await readFile(join(directory, 'status.json'), 'utf8'))
    assert.equal(status.state, 'idle')
    assert.equal(status.runMode, 'viewer-driven')
    assert.equal(status.lastFullSyncAt, '2026-11-28T00:00:00Z')
    assert.deepEqual(state, before)
  } finally { await rm(directory, { recursive: true, force: true }) }
})

test('viewer expiry closes the browser after a complete cycle and returns from the daemon', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'collector-expiry-'))
  let checks = 0, cycles = 0, closes = 0, inCycle = false
  try {
    await runCollectorBrowser({ onlyWhenOpen: true, stateDir: directory, output: directory }, { mode: 'daemon' }, {}, {
      checkActivity: async () => ({ active: ++checks === 1 }),
      pause: async () => {},
      launch: async () => ({ pages: () => [{ isClosed: () => false }], close: async () => {
        assert.equal(inCycle, false); closes++
      } }),
      runCycle: async () => { inCycle = true; cycles++; await Promise.resolve(); inCycle = false },
    })
    assert.equal(checks, 2)
    assert.equal(cycles, 1)
    assert.equal(closes, 1)
    assert.equal(JSON.parse(await readFile(join(directory, 'status.json'), 'utf8')).state, 'idle')
  } finally { await rm(directory, { recursive: true, force: true }) }
})

test('activity lookup failure and malformed activity both fail closed', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'collector-offline-'))
  try {
    for (const checkActivity of [async () => { throw new Error('sensitive network diagnostic') }, async () => ({ active: 'true' })]) {
      await runCollectorBrowser({ onlyWhenOpen: true, stateDir: directory, output: directory }, { mode: 'daemon' }, {}, {
        checkActivity,
        launch: async () => assert.fail('unconfirmed activity must never launch Chromium'),
      })
      assert.ok(!await readFile(join(directory, 'status.json'), 'utf8').then(text => text.includes('sensitive')))
    }
  } finally { await rm(directory, { recursive: true, force: true }) }
})

test('manual one-shot still works in viewer-driven configuration without a viewer lookup', async () => {
  let cycles = 0
  await runCollectorBrowser({ onlyWhenOpen: true }, { mode: 'once' }, {}, {
    checkActivity: async () => assert.fail('manual capture must not depend on an open viewer'),
    launch: async () => ({ pages: () => [{ isClosed: () => false }], close: async () => {} }),
    runCycle: async () => { cycles++ },
  })
  assert.equal(cycles, 1)
})

test('daemon closes an aged browser between cycles and preserves the same collector state and profile', async () => {
  let clock = 0, activeCycle = false
  const launched = [], captured = [], closed = []
  const state = { completed: {} }
  const config = { profile: '/synthetic/profile', jrdbUser: 'fixture', jrdbPassword: 'fixture' }
  const listeners = process.listenerCount('SIGTERM')
  await runCollectorBrowser(config, { mode: 'daemon' }, state, {
    now: () => clock,
    pause: async () => {},
    async launch(profile, options) {
      assert.equal(profile, config.profile)
      assert.equal(options.headless, true)
      assert.equal(Object.hasOwn(options, 'channel'), false)
      assert.deepEqual(options.httpCredentials, { username: 'fixture', password: 'fixture', origin: 'https://jrdb.com' })
      const id = launched.length + 1
      launched.push(id)
      return {
        pages: () => [{ id, isClosed: () => false }],
        async close() { assert.equal(activeCycle, false); closed.push(id) },
      }
    },
    async runCycle(page, observedConfig, observedState, force) {
      activeCycle = true
      assert.equal(observedConfig, config)
      assert.equal(observedState, state)
      assert.equal(force, false)
      captured.push(page.id)
      state.completed[captured.length] = true
      clock += 15 * 60 * 1000
      activeCycle = false
      if (captured.length === 3) process.emit('SIGTERM')
    },
  })
  assert.deepEqual(captured, [1, 1, 2])
  assert.deepEqual(closed, [1, 2])
  assert.equal(Object.keys(state.completed).length, 3)
  assert.equal(process.listenerCount('SIGTERM'), listeners)
})

test('a closed page is replaced on the next daemon cycle', async () => {
  let captured = 0, launches = 0, closes = 0
  await runCollectorBrowser({ profile: '/fixture' }, { mode: 'daemon' }, {}, {
    now: () => 0,
    pause: async () => {},
    async launch() {
      const id = ++launches
      return {
        pages: () => [{ id, isClosed: () => captured > 0 }],
        async close() { closes++ },
      }
    },
    async runCycle(page) {
      assert.equal(page.id, captured + 1)
      if (++captured === 2) process.emit('SIGINT')
    },
  })
  assert.equal(launches, 2)
  assert.equal(closes, 2)
})

test('one-shot headful capture keeps the visible dedicated browser and always closes it', async () => {
  let closed = false, captured = 0
  await runCollectorBrowser({ profile: '/fixture' }, { mode: 'once', headful: true }, {}, {
    async launch(_profile, options) {
      assert.equal(options.channel, 'chromium')
      assert.equal(options.headless, false)
      return {
        pages: () => [],
        async newPage() { return { fixture: true } },
        async close() { closed = true },
      }
    },
    async runCycle(page, _config, _state, force) {
      assert.equal(page.fixture, true)
      assert.equal(force, true)
      captured++
    },
  })
  assert.equal(captured, 1)
  assert.equal(closed, true)
})

test('login keeps its visible browser until the login window is closed', async t => {
  t.mock.method(console, 'log', () => {})
  let closed = false, waiting = false
  await runCollectorBrowser({ profile: '/fixture' }, { mode: 'login' }, {}, {
    async launch(_profile, options) {
      assert.equal(options.channel, 'chromium')
      assert.equal(options.headless, false)
      return {
        pages: () => [{
          async goto(url) { assert.equal(url, 'https://jrdb.com/member/') },
        }],
        once(event, callback) {
          assert.equal(event, 'close')
          waiting = true
          callback()
        },
        async close() { assert.equal(waiting, true); closed = true },
      }
    },
    async runCycle() { assert.fail('login must not capture or sync') },
  })
  assert.equal(closed, true)
})

test('a failed browser launch removes signal handlers and propagates the failure', async () => {
  const before = process.listenerCount('SIGINT')
  const failure = new Error('synthetic launch error')
  await assert.rejects(runCollectorBrowser({ profile: '/fixture' }, { mode: 'once' }, {}, {
    async launch() { throw failure },
  }), error => error === failure)
  assert.equal(process.listenerCount('SIGINT'), before)
})

test('a browser that fails to close is never replaced by an overlapping browser', async () => {
  let clock = 0, launches = 0
  const failure = new Error('synthetic close error')
  await assert.rejects(runCollectorBrowser({ profile: '/fixture' }, { mode: 'daemon' }, {}, {
    now: () => clock,
    pause: async () => {},
    async launch() {
      launches++
      return { pages: () => [{ isClosed: () => false }], async close() { throw failure } }
    },
    async runCycle() { clock += 31 * 60 * 1000 },
  }), error => error === failure)
  assert.equal(launches, 1)
})

test('capture errors remain redacted and an aged failed browser is rotated before retry', async t => {
  t.mock.method(console, 'error', () => {})
  const directory = await mkdtemp(join(tmpdir(), 'collector-browser-'))
  let clock = 0, launches = 0, captures = 0, closes = 0
  try {
    await runCollectorBrowser({ profile: '/fixture', stateDir: directory }, { mode: 'daemon' }, {}, {
      now: () => clock,
      pause: async () => {},
      async launch() {
        launches++
        return { pages: () => [{ isClosed: () => false }], async close() { closes++ } }
      },
      async runCycle() {
        if (++captures === 1) {
          clock += 31 * 60 * 1000
          throw new Error('sensitive synthetic diagnostic')
        }
        process.emit('SIGTERM')
      },
    })
    const status = JSON.parse(await readFile(join(directory, 'status.json'), 'utf8'))
    assert.equal(status.state, 'error')
    assert.equal(status.code, 'capture_failed')
    assert.ok(!JSON.stringify(status).includes('sensitive'))
    assert.equal(launches, 2)
    assert.equal(closes, 2)
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})
