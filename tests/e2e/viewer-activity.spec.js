import { test, expect } from '@playwright/test'
import { mkdtemp, rm, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createCompanionHandler, createCompanionService } from '../../server/companion.js'
import { runCollectorBrowser } from '../../collector/run.mjs'
import { memoryStore, request } from '../fixtures/companion.js'

test('opening the website starts collection; one remaining tab keeps it alive; closing all tabs stops it', async ({ browser }) => {
  const directory = await mkdtemp(join(tmpdir(), 'viewer-story-'))
  const ownerId = 'viewer-story-owner', store = memoryStore()
  let clock = Date.parse('2026-11-29T10:00:00Z'), viewerReads = 0
  const service = createCompanionService({ store, ownerId, now: () => clock })
  const handler = createCompanionHandler({ service, ownerId,
    authenticateUser: async () => null,
    authenticateDevice: async req => req.headers.cookie?.includes('viewer_fixture=approved') ? { id: ownerId } : null,
  })
  const context = await browser.newContext({ baseURL: 'http://127.0.0.1:4183' })
  await context.addCookies([{ name: 'viewer_fixture', value: 'approved', url: 'http://127.0.0.1:4183', httpOnly: true }])
  const errors = []
  context.on('page', page => page.on('pageerror', error => errors.push(error.message)))
  await context.route('https://*.supabase.co/**', route => route.fulfill({ status: 503, json: { message: 'fixture unavailable' } }))
  await context.route('**/api/device**', route => route.fulfill({ json: { session: { user: { id: ownerId }, device: { id: 'viewer-fixture' } } } }))
  await context.route('**/api/companion**', async route => {
    const req = route.request(), url = new URL(req.url()), headers = await req.allHeaders()
    const response = await request(handler, { method: req.method(), token: null, headers: { ...headers, host: url.host },
      query: Object.fromEntries(url.searchParams), body: req.postData() ?? undefined })
    if (headers['x-race-viewer'] === '1' && response.body.viewerActivity?.active) viewerReads++
    await route.fulfill({ status: response.status, headers: response.headers, json: response.body })
  })
  try {
    expect((await service.getViewerActivity()).active).toBe(false)
    const first = await context.newPage()
    await first.goto('/')
    await expect.poll(() => viewerReads).toBeGreaterThan(0)
    const second = await context.newPage()
    await second.clock.install()
    await second.goto('/')
    await expect.poll(() => viewerReads).toBeGreaterThan(1)
    await second.waitForLoadState('networkidle')
    await first.close()
    clock += 90_000
    const before = viewerReads
    await second.clock.runFor(60_001)
    await expect.poll(() => viewerReads).toBeGreaterThan(before)
    await expect.poll(async () => (await service.getViewerActivity()).expiresAt).toBe(new Date(clock + 120_000).toISOString())
    expect((await service.getViewerActivity()).active).toBe(true)
    let cycles = 0, closes = 0, pauses = 0, inCycle = false
    await runCollectorBrowser({ onlyWhenOpen: true, stateDir: directory, output: directory }, { mode: 'daemon' }, {}, {
      checkActivity: () => service.getViewerActivity(),
      launch: async () => {
        const captureContext = await browser.newContext(), capturePage = await captureContext.newPage()
        return { pages: () => [capturePage], close: async () => {
          expect(inCycle).toBe(false); closes++; await captureContext.close()
        } }
      },
      runCycle: async page => { inCycle = true; await page.setContent('<p>synthetic collector cycle</p>'); cycles++; inCycle = false },
      pause: async () => {
        if (pauses++ % 30 !== 0) return
        if (cycles === 1) { clock += 90_000; expect((await service.getViewerActivity()).active).toBe(true) }
        else { await second.close(); clock += 120_001 }
      },
    })
    expect(cycles).toBe(2)
    expect(closes).toBe(1)
    expect((await service.getViewerActivity()).active).toBe(false)
    expect(JSON.parse(await readFile(join(directory, 'status.json'), 'utf8')).state).toBe('idle')
    expect(store.files.size).toBe(1)
    expect(errors).toEqual([])
  } finally { await context.close(); await rm(directory, { recursive: true, force: true }) }
})

test('collection status remains readable on desktop and mobile, including idle, failure and loading', async ({ page }) => {
  await page.route('https://*.supabase.co/**', route => route.fulfill({ status: 503, json: {} }))
  await page.goto('/market-preview.html?state=empty')
  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 900 })
    await page.evaluate(async () => {
      const { default: React } = await import('/node_modules/.vite/deps/react.js')
      const { default: ReactDOM } = await import('/node_modules/.vite/deps/react-dom_client.js')
      const { default: Panel } = await import('/src/AutomationPanel.jsx')
      document.getElementById('root').hidden = true
      const mount = document.createElement('div'); document.body.append(mount)
      globalThis.viewerPanelRoot = ReactDOM.createRoot(mount)
      globalThis.renderViewerPanel = sync => globalThis.viewerPanelRoot.render(React.createElement(Panel, { sync, onRefresh: () => {} }))
      globalThis.renderViewerPanel({ data: { status: { state: 'idle', runMode: 'viewer-driven', lastRunAt: '2026-01-01T00:00:00Z' } } })
    })
    await expect(page.getByText('サイトの利用待ち', { exact: true })).toBeVisible()
    await expect(page.getByText('しばらく応答がありません', { exact: true })).toHaveCount(0)
    await page.evaluate(() => globalThis.renderViewerPanel({data:{status:{state:'capturing',runMode:'startup-only',lastRunAt:'2026-01-01T00:00:00Z'}}}))
    await expect(page.getByText('起動時の取得中',{exact:true})).toBeVisible()
    await page.evaluate(() => globalThis.renderViewerPanel({data:{status:{state:'partial',runMode:'startup-only',lastRunAt:'2026-01-01T00:00:00Z'}}}))
    await expect(page.getByText('一部未取得・手動で再取得',{exact:true})).toBeVisible()
    await page.evaluate(() => globalThis.renderViewerPanel({data:{status:{state:'completed',runMode:'startup-only',lastRunAt:'2026-01-01T00:00:00Z'}}}))
    await expect(page.getByText('起動時の取得を終了・待機',{exact:true})).toBeVisible()

    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
    await page.screenshot({ path: `.qa/viewer-status-${width}.png`, fullPage: true })
    await page.evaluate(() => globalThis.renderViewerPanel({ loading: true, data: {} }))
    await expect(page.getByRole('button', { name: '同期中…' })).toBeDisabled()
    await page.evaluate(() => globalThis.renderViewerPanel({ error: '同期できませんでした。', data: { viewerActivity: { state: 'unavailable', message: '利用状態を通知できませんでした。' } } }))
    await expect(page.getByRole('alert')).toHaveCount(2)
    await page.evaluate(() => { globalThis.viewerPanelRoot.unmount() })
  }
})
