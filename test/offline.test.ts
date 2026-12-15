import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { buildSync } from 'esbuild'
import type * as Offline from '../src/lib/offline.ts'

const html = '<script src="/assets/main.js"></script><link href="/assets/main.css">'
function environment() {
  const files = new Map<string, Response>()
  const storage = new Map<string, string>()
  const cache = {
    match: async (url: string) => files.get(url)?.clone(),
    put: async (url: string, r: Response) => { files.set(url, r.clone()) },
    delete: async (url: string) => files.delete(url),
  }
  const messages: any[] = []
  const context = {
    matchMedia: () => ({ matches: false, addEventListener() {} }), URLSearchParams, Response, AbortController, Event, Headers, setTimeout, clearTimeout,
    caches: { open: async () => cache }, dispatchEvent() {}, addEventListener() {},
    window: { webkit: { messageHandlers: { tandemAudio: { postMessage: (m: any) => messages.push(m) } } } },
    localStorage: { getItem: (k: string) => storage.get(k), setItem: (k: string, v: string) => storage.set(k, v) },
    navigator: { serviceWorker: { controller: {} as unknown } }, $state: (v: unknown) => v,
    fetch: async (url: string) => new Response(url),
  }
  return { context, messages, files }
}

test('W5：背景更新與立刻更新任一檔失敗保留舊入口，成功後才切換', async () => {
  const { files, context } = environment()
  files.set('/index.html', new Response('舊版'))
  const handlers: Record<string, Function> = {}
  let fail = true
  context.fetch = async url => new Response(url === '/index.html' ? html : url, {
    status: fail && url.endsWith('.css') ? 503 : 200,
  })
  runInNewContext(readFileSync('public/sw.js', 'utf8'), { ...context, self: {
    addEventListener: (name: string, fn: Function) => { handlers[name] = fn },
  } })
  async function update() {
    let result, job
    handlers.message({ data: 'prepareShell', ports: [{ postMessage: (v: boolean) => { result = v } }],
      waitUntil: (p: Promise<void>) => { job = p } })
    await job
    return result
  }
  assert.equal(await update(), false)
  assert.equal(await files.get('/index.html')!.clone().text(), '舊版')
  fail = false
  assert.equal(await update(), true)
  assert.ok(files.has('/assets/main.js') && files.has('/assets/main.css'))
  assert.equal(await files.get('/index.html')!.text(), html)
})

function setup() {
  const env = environment()
  const { context, files } = env
  for (const u of ['/index.html', '/assets/main.js', '/assets/main.css']) files.set(u, new Response(html))
  const src = buildSync({ stdin: { contents: `
    export * from './src/lib/offline.ts'
    import { native } from './src/reader/native.ts'
    native.update({ state: 'idle', gen: 0, ackSeq: 0 })
  `, resolveDir: process.cwd() }, bundle: true, format: 'iife', globalName: 'api', write: false })
  const api: typeof Offline = runInNewContext(src.outputFiles[0].text + ';api', context)
  return { ...env, api }
}

test('V1–V4、V7、V9、W5：最近看過升級手動存，版本化字幕與清單都吻合才算已存', async () => {
  const { api, context, messages, files } = setup()
  const audio = { id: 'voice', url: '/api/audio/voice?v=1', vtt: '/api/vtt/voice', cover: null }
  const item = { id: 'book', title: '書', settings: {}, realKind: 'md', audio }
  const fetched: string[] = []
  context.fetch = async url => {
    fetched.push(url)
    return Response.json(url.startsWith('/api/item/') ? item : {})
  }
  const recent = api.keepRecent('book')
  await Promise.all([recent, api.saveItem('book', () => {})])
  assert.ok(fetched.includes('/api/library') && fetched.includes('/api/vtt/voice?av=1'))
  assert.ok(!fetched.includes(audio.url))
  assert.equal((await files.get('/api/item/book?saved=1')!.clone().json()).audio.url, audio.url)
  assert.equal(messages[0].cmd, 'download')
  assert.equal(messages[0].audioId, 'voice')
  assert.equal(messages[0].vttUrl, '/api/vtt/voice?av=1')
  assert.ok(!api.isSaved('book'))
  const entry = { bookId: 'book', audioId: 'voice', audioUrl: audio.url, state: 'failed', frac: 0, bytes: 0 }
  await api.receiveSaved({ ready: true, list: [entry], removed: [] })
  assert.ok(!api.isSaved('book'))
  assert.equal(api.audioProgress('book', audio.url), null)
  entry.state = 'downloading'
  entry.frac = 0.42
  await api.receiveSaved({ ready: true, list: [entry], removed: [] })
  assert.equal(api.audioProgress('book', audio.url), 0.42)
  assert.equal(api.audioProgress('book', '/api/audio/voice?v=2'), null)
  assert.ok(!api.isSaved('book'))
  entry.state = 'done'
  entry.bytes = 1234
  await api.receiveSaved({ ready: true, list: [entry], removed: [] })
  assert.ok(api.isSaved('book'))
  assert.equal(api.savedList().book.bytes, 1234)
  assert.equal((await api.storageInfo()).usage, 1234)
  assert.ok(await api.offlineReady('book'))
  files.set('/index.html', new Response(html.replaceAll('/assets/', './assets/')))
  assert.ok(await api.offlineReady('book'))
  for (const key of ['/assets/main.css', '/api/library', '/api/md/book']) {
    const old = files.get(key)!
    files.delete(key)
    assert.ok(!await api.offlineReady('book'))
    files.set(key, old)
  }
  context.navigator.serviceWorker.controller = null
  assert.ok(!await api.offlineReady('book'))
})

test('V5、V6、V8：新版不覆蓋離線快照，確認刪除後才清快取並回 ackRemoved', async () => {
  const { api, context, messages, files } = setup()
  const audio = { id: 'voice', url: '/api/audio/voice?v=1', vtt: '/api/vtt/voice', cover: null }
  context.fetch = async () => Response.json({ id: 'book', title: '書', settings: {}, audio })
  await api.saveItem('book', () => {})
  await api.receiveSaved({ ready: true, list: [{ bookId: 'book', audioId: 'voice',
    audioUrl: audio.url, state: 'done', frac: 1, bytes: 20 }], removed: [] })
  assert.ok(api.isSaved('book'))
  audio.url = '/api/audio/voice?v=2'
  assert.equal((await api.openNativeItem('book')).item.audio?.url, audio.url)
  assert.ok(api.changed('book', audio.url))
  assert.equal(api.savedList().book?.audioUrl, '/api/audio/voice?v=1')
  assert.ok(!api.isSaved('book'))
  await assert.rejects(api.saveItem('book', () => {}), /有新版/)
  context.fetch = async () => { throw new TypeError() }
  assert.equal((await api.openNativeItem('book')).item.audio?.vtt, '/api/vtt/voice?av=1')
  assert.ok(api.isSaved('book'))
  await api.removeItem('book')
  assert.equal(messages.at(-1).cmd, 'remove')
  await api.receiveSaved({ ready: false, list: [], removed: ['book'] })
  assert.ok(files.has('/api/item/book?saved=1'))
  await api.receiveSaved({ ready: true, list: [], removed: ['book'] })
  assert.ok(!files.has('/api/item/book?saved=1'))
  assert.equal(messages.at(-1).cmd, 'ackRemoved')
  await assert.rejects(api.saveItem('book', () => {}), /正在清除/)
  await api.receiveSaved({ ready: true, list: [], removed: [] })
  assert.ok(!api.clearing('book'))
})

test('V5：文字快照新增配對要提示換版，不能當作已存音檔', async () => {
  const { api, context } = setup()
  const book = { id: 'book', title: '書', settings: {} }
  context.fetch = async () => Response.json({ ...book, audio: null })
  await api.saveItem('book', () => {})
  assert.ok(api.isSaved('book'))
  const audio = { id: 'voice', url: '/api/audio/voice?v=1', vtt: '/api/vtt/voice', cover: null }
  context.fetch = async () => Response.json({ ...book, audio })
  await api.openNativeItem('book')
  assert.ok(api.changed('book', audio.url))
  assert.ok(!api.isSaved('book'))
  assert.ok(api.savedList().book)
  await assert.rejects(api.saveItem('book', () => {}), /有新版/)
})

for (const known of [true, false]) test('V8：原生沒有下載紀錄也能移除並重存，事先就緒=' + known, async () => {
  const { api, context, messages, files } = setup()
  const audio = { id: 'voice', url: '/api/audio/voice?v=1', vtt: '/api/vtt/voice', cover: null }
  context.fetch = async () => Response.json({ id: 'book', title: '書', settings: {}, audio })
  await api.saveItem('book', () => {})
  await api.receiveSaved({ ready: known, list: [], removed: [] })
  audio.url = '/api/audio/voice?v=2'
  await api.openNativeItem('book')
  await api.removeItem('book')
  if (!known) {
    assert.ok(api.clearing('book'))
    await api.receiveSaved({ ready: true, list: [], removed: [] })
  }
  assert.ok(!api.clearing('book'))
  assert.ok(!files.has('/api/item/book?saved=1'))
  assert.ok(!messages.some(m => m.cmd === 'ackRemoved'))
  await api.saveItem('book', () => {})
  assert.equal(messages.at(-1).audioUrl, audio.url)
})

test('相對路徑外殼以根路徑快取程式與樣式', async () => {
  const { context, files } = environment()
  context.fetch = async url => new Response(url === '/index.html' ? html.replaceAll('/assets/', './assets/') : url)
  await runInNewContext(readFileSync('public/sw.js', 'utf8') + '\nprepareShell()', {
    ...context, self: { addEventListener() {} },
  })
  assert.deepEqual([...files.keys()].sort(), ['/assets/main.css', '/assets/main.js', '/index.html'])
})
