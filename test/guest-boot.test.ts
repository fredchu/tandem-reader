import { test } from 'node:test'
import assert from 'node:assert/strict'
import { runInNewContext } from 'node:vm'
import { buildSync } from 'esbuild'

const CODE = 'G'.repeat(22)

// 把前端模組打包後丟進假的瀏覽器跑：document 上有沒有訪客標記由 meta 決定
function boot(entry: string, o: { meta?: string | null; bridge?: boolean } = {}) {
  const storage = new Map<string, string>()
  const listeners = new Map<string, Function[]>()
  const reads: string[] = []
  const fetched: string[] = []
  const beacons: string[] = []
  let audios = 0
  const meta = o.meta === undefined ? CODE : o.meta
  const style = { setProperty() {} }
  const context: Record<string, unknown> = {
    document: {
      querySelector: (sel: string) => sel === 'meta[name="tandem-guest"]' && meta !== null ? { getAttribute: (k: string) => k === 'content' ? meta : null } : null,
      documentElement: { dataset: {}, style },
    },
    matchMedia: () => ({ matches: false, addEventListener() {} }),
    navigator: { userAgent: 'test', onLine: true, sendBeacon: (u: string) => { beacons.push(u); return true } },
    caches: { match: async (url: string) => { reads.push(url); return Response.json({ title: '書' }) } },
    localStorage: { getItem: (k: string) => { reads.push(k); return storage.get(k) ?? null }, setItem: (k: string, v: string) => { storage.set(k, v) } },
    addEventListener: (name: string, fn: Function) => { listeners.set(name, [...(listeners.get(name) ?? []), fn]) },
    fetch: async (url: string) => { fetched.push(String(url)); return new Response('{}') },
    Audio: class { constructor() { audios++ } addEventListener() {} },
    location: { hash: '#/' },
    Response, Blob, URLSearchParams, setTimeout, clearTimeout, console,
    $state: (v: unknown) => v,
  }
  context.window = context
  const posted: unknown[] = []
  if (o.bridge) context.webkit = { messageHandlers: { tandemAudio: { postMessage: (m: unknown) => posted.push(m) } } }
  const src = buildSync({ stdin: { contents: entry, resolveDir: process.cwd() }, bundle: true, format: 'iife', globalName: 'mod', write: false })
  const fire = async (name: string) => { for (const fn of listeners.get(name) ?? []) await fn() }
  return { storage, reads, fetched, beacons, posted, fire, audios: () => audios, load: () => runInNewContext(src.outputFiles[0].text + ';mod', context) }
}

test('guestCode comes from the page meta and nothing else', () => {
  assert.equal(boot(`export { guestCode } from './src/lib/guest.ts'`).load().guestCode, CODE)
  assert.equal(boot(`export { guestCode } from './src/lib/guest.ts'`, { meta: null }).load().guestCode, null)
  assert.equal(boot(`export { guestCode } from './src/lib/guest.ts'`, { meta: 'bad"code' }).load().guestCode, null)
})

test('guest prefs use their own key and never read the owner prefs', () => {
  const b = boot(`export { prefs, savePrefs } from './src/lib/prefs.svelte.ts'`)
  b.storage.set('tandem:prefs', JSON.stringify({ fontSize: 12 }))
  b.storage.set('tandem:guest:prefs', JSON.stringify({ fontSize: 30 }))
  const m = b.load()
  assert.equal(m.prefs.fontSize, 30)
  m.prefs.fontSize = 22
  m.savePrefs()
  assert.equal(JSON.parse(b.storage.get('tandem:guest:prefs')!).fontSize, 22)
  assert.equal(b.storage.get('tandem:prefs'), JSON.stringify({ fontSize: 12 }))

  const owner = boot(`export { prefs, savePrefs } from './src/lib/prefs.svelte.ts'`, { meta: null })
  owner.storage.set('tandem:prefs', JSON.stringify({ fontSize: 12 }))
  const o = owner.load()
  assert.equal(o.prefs.fontSize, 12)
  o.savePrefs()
  assert.ok(!owner.storage.has('tandem:guest:prefs'))
})

test('guest api sends nothing to /api, even with pending progress', async () => {
  const b = boot(`export * from './src/lib/api.ts'`)
  b.storage.set('tandem:pending', JSON.stringify({ book: { ch: 0, at: 1 } }))
  const api = b.load()
  await b.fire('online')
  await api.flush()
  api.savePos('book', { ch: 1, at: 2 }, true)
  api.beacon('book', { ch: 1, at: 2 })
  await assert.rejects(api.send('PUT', '/api/progress/book', { ch: 1, at: 3 }))
  await assert.rejects(api.getJson('/api/item/book'))
  await new Promise((r) => setTimeout(r, 10))
  assert.deepEqual(b.fetched, [])
  assert.deepEqual(b.beacons, [])
  assert.equal(b.storage.get('tandem:pending'), JSON.stringify({ book: { ch: 0, at: 1 } }), '主站待送的進度原封不動')
  assert.ok(![...b.storage.keys()].some((k) => k.startsWith('tandem:pos:')))
  // 讀分享入口照常
  await api.getJson(`/s/${CODE}/item`)
  assert.deepEqual(b.fetched, [`/s/${CODE}/item`])
})

test('owner api still flushes when back online', async () => {
  const b = boot(`export * from './src/lib/api.ts'`, { meta: null })
  b.storage.set('tandem:pending', JSON.stringify({ book: { ch: 0, at: 1 } }))
  b.load()
  await b.fire('online')
  assert.deepEqual(b.fetched, ['/api/progress/book'])
})

test('guest session builds no player and loads no sound', () => {
  const b = boot(`export { player, browser } from './src/lib/session.svelte.ts'`)
  const s = b.load()
  assert.equal(s.browser, null)
  assert.equal(b.audios(), 0)
  assert.equal(s.player.playing, false)
  assert.doesNotThrow(() => { s.player.toggle(); s.player.seek(3); s.player.jump(5) })
  assert.deepEqual(b.fetched, [])
  const owner = boot(`export { player, browser } from './src/lib/session.svelte.ts'`, { meta: null })
  assert.ok(owner.load().browser)
  assert.equal(owner.audios(), 2, '登入版照舊建播放器')
})

test('guest mode ignores the iOS app bridge', () => {
  const guest = boot(`export { native } from './src/reader/native.ts'`, { bridge: true })
  assert.equal(guest.load().native, null)
  assert.deepEqual(guest.posted, [])
  const owner = boot(`export { native } from './src/reader/native.ts'`, { meta: null, bridge: true })
  assert.ok(owner.load().native, '登入版照舊接原生橋')
})

test('guest send rejects every method even under the current share', async () => {
  const b = boot(`export * from './src/lib/api.ts'`)
  const api = b.load()
  for (const method of ['GET', 'POST', 'PUT', 'DELETE']) {
    await assert.rejects(api.send(method, `/s/${CODE}/item`), /guest/)
  }
  assert.deepEqual(b.fetched, [])
})

test('guest getJson rejects double dots before fetch', async () => {
  const b = boot(`export * from './src/lib/api.ts'`)
  const api = b.load()
  for (const path of ['../../api/me', 'a..b', '%2e%2E/item', '.%2e/item']) {
    await assert.rejects(api.getJson(`/s/${CODE}/${path}`), /guest/)
  }
  assert.deepEqual(b.fetched, [])
})

test('guest cachedJson skips the owner cache', async () => {
  const b = boot(`export * from './src/lib/api.ts'`)
  assert.equal(await b.load().cachedJson('/api/item/book'), null)
  assert.ok(!b.reads.includes('/api/item/book'))
})

test('guest localPos skips the owner position', () => {
  const b = boot(`export * from './src/lib/api.ts'`)
  b.storage.set('tandem:pos:book', JSON.stringify({ ch: 1, at: 2 }))
  assert.equal(b.load().localPos('book'), null)
  assert.ok(!b.reads.includes('tandem:pos:book'))
})
