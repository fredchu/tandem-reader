import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { createServer } from 'node:net'
import { createServer as createHttpServer, request } from 'node:http'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { markBrowser } from './fixtures/mark-browser.ts'
import Database from 'better-sqlite3'
import { marksBook } from './fixtures/marks-book.ts'
import { htmlMarkIndex } from '../server/marks.ts'
import { indexWords } from '../shared/mark-index.ts'

async function freePort() {
  const server = createServer()
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  assert.ok(address && typeof address !== 'string')
  await new Promise<void>((resolve) => server.close(() => resolve()))
  return address.port
}

test('real API: appended EPUB, changed and moved quotes, full successor chain, edits, deletion, global lists and raw data retention', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'tandem-marks-'))
  const books = join(dir, 'books'), data = join(dir, 'data')
  mkdirSync(books); mkdirSync(data)
  const file = join(books, 'daily.epub')
  const chaptersA = ['<p>目錄一</p>', '<p>Opening. Alpha quotation!</p>', '<p>Second quotation.</p>', '<p>Travelling quotation.</p>']
  writeFileSync(file, marksBook(chaptersA))
  const url = `http://127.0.0.1:${await freePort()}`
  const child = spawn(process.execPath, ['--experimental-strip-types', 'server/main.ts'], {
    env: { PATH: process.env.PATH, HOME: dir, TANDEM_DATA: data, TANDEM_LIBRARY: books, TANDEM_DIST: resolve('dist'), HOST: '127.0.0.1', PORT: new URL(url).port, TANDEM_SMB_CACHE_SETTLE_MS: '100' },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  let output = ''
  child.stdout.on('data', (b) => { output += b }); child.stderr.on('data', (b) => { output += b })
  t.after(async () => {
    if (child.exitCode === null && child.signalCode === null) {
      const close = once(child, 'close'); child.kill('SIGTERM')
      const timer = setTimeout(() => child.kill('SIGKILL'), 3000)
      try { await close } finally { clearTimeout(timer) }
    }
    rmSync(dir, { recursive: true, force: true })
  })
  async function api(path: string, method = 'GET', body?: unknown): Promise<any> {
    const r = await fetch(url + path, { method, headers: { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
    assert.equal(r.status, 200, `${method} ${path}: ${await r.clone().text()}`)
    return r.json()
  }
  async function scanned(previous?: string) {
    const until = Date.now() + 30_000
    while (Date.now() < until) {
      if (child.exitCode !== null) assert.fail(output)
      try {
        const status = await fetch(url + '/api/status').then((r) => r.json())
        if (status.count && !status.scan.running) {
          const library = await api('/api/library')
          const id = library.items.find((i: any) => i.kind === 'epub')?.id
          if (id && id !== previous) return id as string
        }
      } catch { /* 啟動與重掃尚未完成時，等待真實書目變更。 */ }
      await new Promise((resolve) => setTimeout(resolve, 100))
    }
    assert.fail(`scan timeout: ${output}`)
  }
  const a = await scanned()
  const db = new Database(join(data, 'user.db'))
  t.after(() => db.close())
  async function add(item: string, ch: number, quote: string, note: string | null = null) {
    const doc = await api(`/api/doc/${item}/${ch}`)
    const index = htmlMarkIndex(doc.html).T
    const q = indexWords(quote)
    const start = index.indexOf(q)
    assert.ok(start >= 0)
    return (await api('/api/marks', 'POST', { item, ch, start, end: start + q.length, quote, note, color: 'line' })).id as string
  }
  const first = await add(a, 1, 'Alpha quotation!', 'Original note')
  const second = await add(a, 2, 'Second quotation.')
  const travelling = await add(a, 3, 'Travelling quotation.')
  const originals = db.prepare('select * from marks order by id').all()
  const chaptersB = [...chaptersA, '<p>New episode with B quotation.</p>']
  chaptersB[0] = '<p>目錄一二三四五更多集數</p>'
  writeFileSync(file, marksBook(chaptersB)); await api('/api/rescan', 'POST')
  const b = await scanned(a)
  let marks = await api(`/api/marks/${b}`)
  assert.equal(marks.length, 3)
  for (const old of originals as any[]) {
    const current = marks.find((m: any) => m.id === old.id)
    assert.deepEqual([current.item, current.ch, current.start, current.end, current.note, current.unresolved], [b, old.ch, old.start, old.end, old.note, false])
  }
  assert.deepEqual(db.prepare('select * from marks order by id').all(), originals, 'projection never mutates original positions or content')
  const bNew = await add(b, 4, 'B quotation.', 'B note')
  const projected = marks.find((m: any) => m.id === first)
  await api('/api/marks', 'POST', { ...projected, note: 'Edited on B', color: 'yellow' })
  await api(`/api/marks/${second}`, 'DELETE')
  marks = await api(`/api/marks/${b}`)
  assert.equal(marks.find((m: any) => m.id === first).note, 'Edited on B')
  assert.equal(marks.find((m: any) => m.id === first).color, 'yellow')
  assert.ok(!marks.some((m: any) => m.id === second))
  assert.equal((db.prepare('select count(*) n from marks').get() as any).n, 4, 'editing a projected id never inserts another row')
  const stored = db.prepare('select * from marks where id = ?').get(first) as any
  assert.equal(stored.item, a)
  assert.equal(stored.note, 'Edited on B')
  assert.equal(stored.color, 'yellow')
  assert.equal(stored.start, (originals as any[]).find((m) => m.id === first).start)
  const chaptersC = ['<p>Updated nav</p>', '<p>Inserted prefix. Opening. Alpha quotation!</p>', '<p>Unrelated replacement.</p>', '<p>Travelling paragraph removed here.</p>', '<p>The episode has been rewritten.</p>', '<p>Travelling quotation.</p>']
  writeFileSync(file, marksBook(chaptersC)); await api('/api/rescan', 'POST')
  const c = await scanned(b)
  marks = await api(`/api/marks/${c}`)
  assert.deepEqual(new Set(marks.map((m: any) => m.id)), new Set([first, travelling, bNew]))
  assert.equal(marks.length, 3)
  const moved = marks.find((m: any) => m.id === first)
  assert.equal(moved.ch, 1)
  assert.equal(moved.start, htmlMarkIndex(chaptersC[1]).T.indexOf('alphaquotation'))
  assert.equal(moved.end, moved.start + 'alphaquotation'.length)
  assert.equal(moved.note, 'Edited on B')
  assert.equal(moved.color, 'yellow')
  assert.equal(marks.find((m: any) => m.id === travelling).ch, 5, 'search other chapters after original chapter misses')
  const missing = marks.find((m: any) => m.id === bNew)
  assert.equal(missing.unresolved, true)
  assert.deepEqual([missing.ch, missing.start, missing.end, missing.quote, missing.note], [-1, -1, -1, 'B quotation.', 'B note'])
  await api('/api/marks', 'POST', { ...missing, note: 'Still editable on C', color: 'blue' })
  marks = await api(`/api/marks/${c}`)
  assert.equal(marks.find((m: any) => m.id === bNew).note, 'Still editable on C')
  assert.equal(marks.find((m: any) => m.id === bNew).color, 'blue')
  const global = await api('/api/marks')
  const now = (await api('/api/now')).marks
  for (const list of [global, now]) {
    assert.equal(list.length, 3)
    assert.ok(list.every((m: any) => m.item === c), 'only the current version is referenced')
  }
  if (process.env.TANDEM_MARKS_UI === '1') await markBrowser(`${url}/#/r/${c}`, async (evaluate, command) => {
    let ready = false
    for (let i = 0; i < 100; i++) {
      try { ready = await evaluate(`!!document.querySelector('button[aria-label="目錄"]')`) } catch { /* 瀏覽器正在切換頁面。 */ }
      if (ready) break
      await new Promise((resolve) => setTimeout(resolve, 100))
    }
    assert.ok(ready, 'real reader opened: ' + await evaluate('document.body.innerText'))
    await evaluate(`document.querySelector('button[aria-label="目錄"]').click()`)
    await new Promise((resolve) => setTimeout(resolve, 100))
    await evaluate(`Array.from(document.querySelectorAll('button')).find(b => b.textContent.trim().startsWith('畫線')).click()`)
    await new Promise((resolve) => setTimeout(resolve, 100))
    const list = await evaluate(`Array.from(document.querySelectorAll('.mk')).map(b => b.textContent)`)
    assert.equal(list.length, 3)
    assert.ok(list.some((s: string) => s.includes('找不到原位') && s.includes('B quotation.') && s.includes('Still editable on C')))
    await evaluate(`Array.from(document.querySelectorAll('.mk')).find(b => b.textContent.includes('找不到原位')).click()`)
    await new Promise((resolve) => setTimeout(resolve, 100))
    assert.equal(await evaluate(`document.querySelector('.editor textarea').value`), 'Still editable on C')
    assert.equal(await evaluate(`document.querySelector('.editor blockquote').textContent`), 'B quotation.')
    await evaluate(`const text = document.querySelector('.editor textarea'); text.value = 'UI edited unresolved'; text.dispatchEvent(new Event('input', { bubbles: true })); document.querySelector('.editor .primary').click()`)
    await new Promise((resolve) => setTimeout(resolve, 300))
    assert.equal((await api(`/api/marks/${c}`)).find((m: any) => m.id === bNew).note, 'UI edited unresolved')
    const screenshot = await command('Page.captureScreenshot')
    writeFileSync('/tmp/tandem-marks-ui.png', Buffer.from(screenshot.data, 'base64'))
    assert.deepEqual(await evaluate(`Array.from(CSS.highlights.get('mark') ?? [], r => r.toString())`), [], 'unresolved marks are never painted in the current chapter')
    await evaluate(`Array.from(document.querySelectorAll('.mk')).find(b => b.textContent.includes('Alpha quotation!')).click()`)
    await new Promise((resolve) => setTimeout(resolve, 300))
    assert.deepEqual(await evaluate(`Array.from(CSS.highlights.get('mark') ?? [], r => r.toString())`), ['Alpha quotation!'], 'repositioned mark paints the correct text in the real DOM')
    console.log('Real reader UI: unresolved quote and note visible; editor saves to original id; repositioned highlight paints Alpha quotation; screenshot /tmp/tandem-marks-ui.png')
  })
  if (process.env.TANDEM_MARKS_UI === '1') await t.test('R3 #1: real Chrome offline Reader restores legacy-only marks cache and migrates it after editing', async (t) => {
    // CDP's page offline flag does not cover SW fetches: cut the origin network too.
    let offline = false
    const proxy = createHttpServer((req, res) => {
      if (offline) { req.socket.destroy(); return }
      const upstream = request(url + req.url, { method: req.method, headers: req.headers }, (reply) => {
        res.writeHead(reply.statusCode!, reply.headers); reply.pipe(res)
      })
      upstream.on('error', () => res.destroy()); req.pipe(upstream)
    })
    await new Promise<void>((resolve) => proxy.listen(0, '127.0.0.1', resolve))
    t.after(() => { proxy.closeAllConnections(); proxy.close() })
    const proxyAddress = proxy.address()
    assert.ok(proxyAddress && typeof proxyAddress !== 'string')
    await markBrowser(`http://127.0.0.1:${proxyAddress.port}/#/r/${c}`, async (rawEvaluate, command) => {
      const evaluate = async (expression: string) => {
        try { return await rawEvaluate(expression) }
        catch (e) { throw new Error(`${e}: ${expression.slice(0, 180)}`) }
      }
      const wait = async (expression: string) => {
        for (let i = 0; i < 150; i++) {
          try { if (await evaluate(expression)) return } catch { /* navigation */ }
          await new Promise((resolve) => setTimeout(resolve, 100))
        }
        assert.fail('Chrome did not reach: ' + expression + '\n' + await evaluate('document.body.innerText'))
      }
      await wait(`!!document.querySelector('button[aria-label="目錄"]')`)
      // Production auto-registers on HTTPS/localhost; this server binds 127.0.0.1.
      await evaluate(`navigator.serviceWorker.register('/sw.js').then(() => navigator.serviceWorker.ready).then(() => true)`)
      await wait('!!navigator.serviceWorker.controller')
      // The first page load can precede SW activation; explicitly warm its immutable assets.
      await evaluate(`Promise.all(performance.getEntriesByType('resource').map(e => e.name).filter(u => u.includes('/assets/')).map(u => fetch(u))) .then(() => true)`)
      await evaluate(`(async () => {
        const cache = await caches.open('tandem-books-v1');
        for (const path of ['/api/item/${c}', '/api/doc/${c}/0', '/api/doc/${c}/1', '/api/doc/${c}/2', '/api/doc/${c}/3']) {
          const response = await fetch(path); if (response.ok) await cache.put(path, response);
        }
        await cache.put('/api/marks/${c}', await fetch('/api/marks/${c}?s2t=0'));
        for (const name of await caches.keys()) {
          const store = await caches.open(name);
          for (const key of await store.keys()) if (new URL(key.url).pathname === '/api/marks/${c}' && new URL(key.url).search) await store.delete(key);
        }
        return true;
      })()`)
      assert.equal(await evaluate(`caches.match('/api/marks/${c}?s2t=0').then(Boolean)`), false)
      offline = true
      await command('Network.enable')
      await command('Network.emulateNetworkConditions', { offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0 })
      assert.equal(await evaluate(`fetch('/api/status').then(() => false, () => true)`), true, 'real network is offline')
      await command('Page.reload')
      await wait(`!!document.querySelector('button[aria-label="目錄"]')`)
      await evaluate(`document.querySelector('button[aria-label="目錄"]').click()`)
      await wait(`Array.from(document.querySelectorAll('button')).some(b => b.textContent.trim().startsWith('畫線'))`)
      await evaluate(`Array.from(document.querySelectorAll('button')).find(b => b.textContent.trim().startsWith('畫線')).click()`)
      await wait(`document.querySelectorAll('.mk').length === 3`)
      const quotes = await evaluate(`Array.from(document.querySelectorAll('.mk'), b => b.textContent)`)
      assert.ok(quotes.some((s: string) => s.includes('Alpha quotation!')))
      await evaluate(`Array.from(document.querySelectorAll('.mk')).find(b => b.textContent.includes('Alpha quotation!')).click()`)
      await wait(`Array.from(CSS.highlights.get('mark') ?? [], r => r.toString()).includes('Alpha quotation!')`)
      assert.equal(await evaluate(`caches.match('/api/marks/${c}?s2t=0').then(Boolean)`), false, 'no new key supplied the offline highlight')
      offline = false
      await command('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 })
      await evaluate(`document.querySelector('button[aria-label="目錄"]').click()`)
      await wait(`Array.from(document.querySelectorAll('button')).some(b => b.textContent.trim().startsWith('畫線'))`)
      await evaluate(`Array.from(document.querySelectorAll('button')).find(b => b.textContent.trim().startsWith('畫線')).click()`)
      await wait(`document.querySelectorAll('.mk').length === 3`)
      await evaluate(`Array.from(document.querySelectorAll('.mk')).find(b => b.textContent.includes('找不到原位')).click()`)
      await wait(`!!document.querySelector('.editor textarea')`)
      await evaluate(`const field = document.querySelector('.editor textarea'); field.value = 'R3 migrated note'; field.dispatchEvent(new Event('input', { bubbles: true })); document.querySelector('.editor .primary').click()`)
      await wait(`caches.match('/api/marks/${c}').then(r => !r)`)
      const migrated = await evaluate(`caches.match('/api/marks/${c}?s2t=0').then(r => r.json())`)
      assert.equal(migrated.find((m: any) => m.id === bNew).note, 'R3 migrated note')
      console.log('R3 real Chrome: offline legacy-only cache restored 3 marks, painted Alpha quotation, then editing migrated to s2t key and removed legacy key')
    })
  })
  assert.equal((db.prepare('select deleted from marks where id = ?').get(second) as any).deleted, 1)
  assert.equal((db.prepare('select quote from marks where id = ?').get(second) as any).quote, 'Second quotation.')
  assert.deepEqual(db.prepare('select old, new from successors order by old').all(), [{ old: a, new: b }, { old: b, new: c }].sort((x, y) => x.old.localeCompare(y.old)))
  await t.test('R2 #10: obsolete marks endpoint returns 404 rather than clearing offline highlights', async () => {
    assert.equal((await fetch(url + `/api/marks/${a}?s2t=0`)).status, 404)
  })
  await t.test('R2 #2: real scan A-B-C-A removes reverse record and keeps old and new A marks', async () => {
    writeFileSync(file, marksBook(chaptersA)); await api('/api/rescan', 'POST')
    assert.equal(await scanned(c), a)
    assert.equal(db.prepare('select * from successors where old = ?').get(a), undefined)
    const newA = await add(a, 1, 'Opening.')
    const rolled = await api(`/api/marks/${a}?s2t=0`)
    assert.ok(rolled.some((m: any) => m.id === first))
    assert.ok(rolled.some((m: any) => m.id === newA))
  })
  await t.test('R2 #8: edit a missing-book mark with null item without INSERT constraints', async () => {
    const catalog = new Database(join(data, 'catalog.db'))
    catalog.prepare('delete from versions where id = ?').run(a); catalog.close()
    const lost = (await api('/api/marks')).find((m: any) => m.id === first)
    assert.equal(lost.item, null)
    await api('/api/marks', 'POST', { ...lost, note: 'Edited missing book', color: 'blue' })
    const row = db.prepare('select * from marks where id = ?').get(first) as any
    assert.equal(row.item, a); assert.equal(row.note, 'Edited missing book'); assert.equal(row.color, 'blue')
  })
  await t.test('R2 #3 / R3 #2: real HTTP 300-chapter cold/warm, three deleted quotes and /api/now across 13 changed books', async () => {
    const catalog = new Database(join(data, 'catalog.db'))
    const user = (db.prepare('select user from marks limit 1').get() as any).user
    const html = '<p>' + '這是一段測試大書章節索引的文字內容。'.repeat(1000) + '</p>'
    const buffer = marksBook(Array(300).fill(html))
    for (let i = 0; i < 13; i++) {
      const id = `http-perf-${i}`, old = `http-old-${i}`, path = join(dir, id + '.epub')
      writeFileSync(path, buffer)
      catalog.prepare('insert into versions(id,kind,path,title,meta) values(?,?,?,?,?)').run(id, 'epub', path, id, JSON.stringify({ chapters: Array.from({ length: 300 }, (_, n) => ({ href: `OPS/c${n}.xhtml` })) }))
      db.prepare('insert into successors values(?,?)').run(old, id)
      const quote = '這是一段測試大書章節索引的文字內容'
      db.prepare('insert into marks(id,user,item,ch,start,end,quote,color,created,updated) values(?,?,?,?,?,?,?,?,?,?)').run(id, user, old, 150, 0, quote.length, quote, 'line', Date.now(), Date.now())
    }
    catalog.close()
    const timed = async (path: string) => { const start = performance.now(); const result = await api(path); return { ms: performance.now() - start, result } }
    // now 先冷跑另一組座標系，避免單本 API 預熱影響全站數字。
    const now = await timed('/api/now')
    assert.equal(now.result.marks.filter((m: any) => m.item?.startsWith('http-perf-')).length, 13)
    const first = await timed('/api/marks/http-perf-0?s2t=1')
    const second = await timed('/api/marks/http-perf-0?s2t=1')
    assert.equal(first.result[0].unresolved, false)
    console.log(`R2 REAL HTTP: 300 chapters first=${first.ms.toFixed(2)}ms second=${second.ms.toFixed(2)}ms; /api/now first across 13 changed books=${now.ms.toFixed(2)}ms`)
    assert.ok(second.ms < 50, `second=${second.ms}`)
    assert.ok(now.ms < 2000, `now=${now.ms}`)
    for (let i = 0; i < 3; i++) {
      const quote = `原段已經刪除不會出現在任何章節的長引文${i}`
      db.prepare('insert into marks(id,user,item,ch,start,end,quote,color,created,updated) values(?,?,?,?,?,?,?,?,?,?)').run(`http-deleted-${i}`, user, 'http-old-0', 0, 0, quote.length, quote, 'line', Date.now(), Date.now())
    }
    const deletedFirst = await timed('/api/marks/http-perf-0?s2t=1')
    const deletedSecond = await timed('/api/marks/http-perf-0?s2t=1')
    assert.equal(deletedSecond.result.filter((m: any) => m.unresolved).length, 3)
    console.log(`R3 REAL HTTP: 300 chapters / 3 deleted long quotes first=${deletedFirst.ms.toFixed(2)}ms second=${deletedSecond.ms.toFixed(2)}ms`)
    assert.ok(deletedSecond.ms < 50, `deleted second=${deletedSecond.ms}`)
  })
})
