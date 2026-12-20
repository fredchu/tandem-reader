import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { createServer } from 'node:net'
import { request } from 'node:http'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import Database from 'better-sqlite3'
import { marksBook } from './fixtures/marks-book.ts'
import { htmlMarkIndex } from '../server/marks.ts'
import { indexWords } from '../shared/mark-index.ts'
import { GUEST_CSP, ROBOTS } from '../server/guest.ts'

const LOGIN = { 'Tailscale-User-Login': 'a@example.com' }
const ARTICLE = `---
title: 分享測試
author: 測試作者
---
第一段有一句要劃線的話。

![圖](https://cdn.example.com/a.png)

![外](https://cdn.example.com/ext.png)

![新格式](https://cdn.example.com/c.avif)

<img src="/api/img/map.json">

第二段會被改掉的句子。

[退訂](https://news.example.com/unsub)
`

async function freePort() {
  const server = createServer()
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  assert.ok(address && typeof address !== 'string')
  await new Promise<void>((resolve) => server.close(() => resolve()))
  return address.port
}

async function start(t: any, yaml: (dirs: { articles: string; books: string; images: string }) => string) {
  const dir = mkdtempSync(join(tmpdir(), 'tandem-share-'))
  const articles = join(dir, 'articles'), books = join(dir, 'books'), images = join(dir, 'images'), data = join(dir, 'data')
  for (const d of [articles, books, images, data]) mkdirSync(d)
  const file = join(articles, 'post.md')
  writeFileSync(file, ARTICLE)
  writeFileSync(join(books, 'book.epub'), marksBook(['<p>電子書內容</p>']))
  writeFileSync(join(images, 'a.png'), 'PNG-A')
  writeFileSync(join(images, 'other.png'), 'PNG-OTHER')
  writeFileSync(join(images, 'c.avif'), 'AVIF-C')
  writeFileSync(join(images, 'map.json'), JSON.stringify({ 'https://cdn.example.com/a.png': 'a.png', 'https://cdn.example.com/other.png': 'other.png', 'https://cdn.example.com/c.avif': 'c.avif' }))
  const config = join(dir, 'tandem.yaml')
  writeFileSync(config, yaml({ articles, books, images }))
  const url = `http://127.0.0.1:${await freePort()}`
  const child = spawn(process.execPath, ['--experimental-strip-types', 'server/main.ts'], {
    env: { PATH: process.env.PATH, HOME: dir, TANDEM_DATA: data, TANDEM_CONFIG: config, TANDEM_DIST: resolve('dist'), HOST: '127.0.0.1', PORT: new URL(url).port, TANDEM_SMB_CACHE_SETTLE_MS: '100' },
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
  const send = (path: string, method = 'GET', body?: unknown, headers: Record<string, string> = LOGIN) =>
    fetch(url + path, { method, headers: { 'Content-Type': 'application/json', ...headers }, body: body === undefined ? undefined : JSON.stringify(body) })
  async function api(path: string, method = 'GET', body?: unknown): Promise<any> {
    const r = await send(path, method, body)
    assert.equal(r.status, 200, `${method} ${path}: ${await r.clone().text()}`)
    return r.json()
  }
  // 等掃完，回傳目前的文章 id（給了 previous 就等到換成新 id）
  async function scanned(previous?: string) {
    const until = Date.now() + 30_000
    while (Date.now() < until) {
      if (child.exitCode !== null) assert.fail(output)
      try {
        const status = await send('/api/status').then((r) => r.json())
        if (status.count && !status.scan.running) {
          const items = (await api('/api/library')).items
          const md = items.find((i: any) => i.kind === 'md')?.id
          const epub = items.find((i: any) => i.kind === 'epub')?.id
          if (md && md !== previous) return { md: md as string, epub: epub as string | undefined }
        }
      } catch { /* 伺服器還在啟動或重掃 */ }
      await new Promise((resolve) => setTimeout(resolve, 100))
    }
    assert.fail(`scan timeout: ${output}`)
  }
  // 原樣送出路徑（fetch 會先把 /s/../ 收掉）
  const raw = (path: string) => new Promise<{ status: number; body: string }>((ok, fail) => {
    const u = new URL(url)
    const req = request({ host: u.hostname, port: u.port, path, method: 'GET' }, (res) => {
      let body = ''
      res.on('data', (b) => { body += b }); res.on('end', () => ok({ status: res.statusCode!, body }))
    })
    req.on('error', fail); req.end()
  })
  return { url, file, data, images, send, api, scanned, raw }
}

const anon = {} as Record<string, string>

test('PUT share with a code never creates or replaces a share', async t => {
  const s = await start(t, ({ articles }) => `users:
  a@example.com: me
  b@example.com: other
publicBase: https://share.example
sources:
  - { type: md, path: ${articles} }
`)
  const { md } = await s.scanned()
  const path = '/api/share/' + md
  const gone = async (code: string, headers = LOGIN) => {
    const r = await s.send(path, 'PUT', { code, notes: true }, headers)
    assert.equal(r.status, 409)
    assert.deepEqual(await r.json(), { error: 'gone' })
  }
  for (const code of [null, '', false, 0, [], {}]) {
    assert.equal((await s.send(path, 'PUT', { code })).status, 400)
  }
  await gone('unknown')
  assert.deepEqual(await s.api('/api/shares'), [])
  const first = await s.api(path, 'PUT', { marks: true })
  await gone(first.code, { 'Tailscale-User-Login': 'b@example.com' })
  await gone('wrong')
  assert.deepEqual(await s.api(path), first)
  const changed = await s.api(path, 'PUT', { code: first.code, notes: true, s2t: true })
  assert.deepEqual(changed, { ...first, marks: false, notes: true, s2t: true })
  assert.deepEqual(await s.api(path), changed)
  await s.api('/api/shares/' + first.code, 'DELETE')
  await gone(first.code)
  assert.deepEqual(await s.api('/api/shares'), [])
  const next = await s.api(path, 'PUT', {})
  assert.notEqual(next.code, first.code)
  await gone(first.code)
  assert.deepEqual(await s.api(path), next)
})

test('share routes: gate, toggles, headers, images, unresolved marks, close and reopen', async (t) => {
  const s = await start(t, ({ articles, books, images }) => `users:
  a@example.com: me
publicBase: https://read.example.com/
shareStripDomains: [news.example.com]
images: ${images}
sources:
  - { type: md, path: ${articles} }
  - { type: epub, path: ${books} }
`)
  const { md, epub } = await s.scanned()

  await t.test('gate unchanged', async () => {
    for (const p of ['/api/library', '/api/shares', `/api/share/${md}`, '/api/me']) {
      assert.equal((await s.send(p, 'GET', undefined, anon)).status, 403, p)
    }
    assert.equal((await s.send(`/api/share/${md}`, 'PUT', { marks: true, notes: true, s2t: false }, anon)).status, 403)
    const shell = await s.send('/', 'GET', undefined, anon)
    assert.equal(shell.status, 200)
    assert.match(await shell.text(), /<div id="app"|<script/)
    assert.equal((await s.api('/api/me')).publicBase, 'https://read.example.com')
  })

  const html = (await s.api(`/api/md/${md}`)).html
  const T = htmlMarkIndex(html).T
  const mark = async (quote: string, note: string | null) => {
    const q = indexWords(quote)
    const start = T.indexOf(q)
    assert.ok(start >= 0, quote)
    return (await s.api('/api/marks', 'POST', { item: md, ch: 0, start, end: start + q.length, quote, note, color: 'line' })).id
  }
  await mark('第一段有一句要劃線的話。', '祕密備註<script>"')
  await mark('第二段會被改掉的句子。', '失效劃線的備註')

  assert.deepEqual(await s.api(`/api/share/${md}`), {})
  const view = await s.api(`/api/share/${md}`, 'PUT', { marks: true, notes: false, s2t: false })
  const code: string = view.code
  assert.match(code, /^[A-Za-z0-9_-]{22}$/)
  assert.equal(view.url, `https://read.example.com/s/${code}`)
  assert.equal(view.item, md)
  assert.equal(view.title, '分享測試')
  assert.equal((await s.api(`/api/share/${md}`)).code, code)

  await t.test('share page without notes', async () => {
    const r = await s.send(`/s/${code}`, 'GET', undefined, anon)
    assert.equal(r.status, 200)
    const body = await r.text()
    assert.equal(r.headers.get('cache-control'), 'no-store')
    assert.equal(r.headers.get('x-robots-tag'), 'noindex, nofollow, noarchive')
    assert.equal(r.headers.get('x-content-type-options'), 'nosniff')
    assert.equal(r.headers.get('referrer-policy'), 'no-referrer')
    assert.equal(r.headers.get('content-security-policy'), GUEST_CSP)
    assert.match(r.headers.get('content-type') ?? '', /text\/html/)
    assert.ok(body.includes(`<meta name="tandem-guest" content="${code}">`))
    assert.ok(body.includes('<meta name="robots" content="noindex, nofollow, noarchive">'))
    assert.ok(body.includes('分享測試'))
    assert.ok(!body.includes('祕密備註'))
    assert.ok(!body.includes('/api/'), '分享頁不指回管理 API')
    assert.ok(!body.includes('news.example.com'))
    const md = await (await s.send(`/s/${code}/md`, 'GET', undefined, anon)).json()
    assert.ok(md.html.includes(`/s/${code}/img/a.png`))
    assert.ok(!md.html.includes('/api/'))
    assert.ok(md.html.includes('查看原圖'))
    assert.ok(!md.html.includes('news.example.com'), '個人連結拿掉')
    assert.ok(md.html.includes('退訂'), '連結文字留著')
    const marks = await (await s.send(`/s/${code}/marks`, 'GET', undefined, anon)).json()
    assert.equal(marks.length, 2)
    assert.ok(!JSON.stringify(marks).includes('祕密備註'))
  })

  await t.test('HEAD follows GET', async () => {
    const r = await s.send(`/s/${code}`, 'HEAD', undefined, anon)
    assert.equal(r.status, 200)
    assert.equal(r.headers.get('cache-control'), 'no-store')
  })

  await t.test('notes on keeps the code and sends the note as data', async () => {
    const again = await s.api(`/api/share/${md}`, 'PUT', { marks: true, notes: true, s2t: false })
    assert.equal(again.code, code)
    const r = await s.send(`/s/${code}/marks`, 'GET', undefined, anon)
    assert.match(r.headers.get('content-type') ?? '', /application\/json/)
    assert.equal(r.headers.get('x-content-type-options'), 'nosniff')
    assert.ok((await r.json()).some((m: any) => m.note === '祕密備註<script>"'))
    const body = await (await s.send(`/s/${code}`, 'GET', undefined, anon)).text()
    assert.ok(!body.includes('祕密備註'), '備註不進頁面與預覽')
  })

  await t.test('marks off hides marks and notes', async () => {
    await s.api(`/api/share/${md}`, 'PUT', { marks: false, notes: true, s2t: false })
    assert.deepEqual(await (await s.send(`/s/${code}/marks`, 'GET', undefined, anon)).json(), [])
    assert.deepEqual((await (await s.send(`/s/${code}/item`, 'GET', undefined, anon)).json()).share, { marks: false, notes: false })
    assert.ok(!(await (await s.send(`/s/${code}`, 'GET', undefined, anon)).text()).includes('祕密備註'))
    await s.api(`/api/share/${md}`, 'PUT', { marks: true, notes: false, s2t: false })
  })

  await t.test('missing flags count as off, not a server error', async () => {
    const r = await s.send(`/api/share/${md}`, 'PUT', {})
    assert.equal(r.status, 200, await r.clone().text())
    const v = await r.json()
    assert.deepEqual([v.code, v.marks, v.notes, v.s2t], [code, false, false, false])
    await s.api(`/api/share/${md}`, 'PUT', { marks: true, notes: false, s2t: false })
  })

  await t.test('only GET and HEAD under /s/', async () => {
    for (const m of ['POST', 'PUT', 'DELETE', 'PATCH']) {
      const r = await s.send(`/s/${code}`, m, {}, anon)
      assert.equal(r.status, 405, m)
      assert.equal(r.headers.get('allow'), 'GET, HEAD')
    }
    assert.equal((await s.send(`/s/${code}/img/a.png`, 'POST', {}, anon)).status, 405)
  })

  await t.test('rejects odd codes and foreign images', async () => {
    const notFound = async (path: string) => {
      const r = await s.send(path, 'GET', undefined, anon)
      assert.equal(r.status, 404, path)
      const body = await r.text()
      assert.ok(body.includes('這個分享已關閉或不存在'), path)
      assert.ok(!body.includes('分享測試') && !body.includes('<div id="app"'), path)
    }
    await notFound('/s/short')
    await notFound(`/s/${'A'.repeat(22)}`)
    await notFound(`/s/${code}x`)
    await notFound(`/s/${code}/img/other.png`)
    await notFound(`/s/${code}/img/..%2Fx`)
    await notFound(`/s/${code}/img/map.json`)
    await notFound(`/s/${code}/extra/path`)
    await notFound('/s/')
    const img = await s.send(`/s/${code}/img/a.png`, 'GET', undefined, anon)
    assert.equal(img.status, 200)
    assert.equal(await img.text(), 'PNG-A')
    assert.equal(img.headers.get('cache-control'), 'no-store')
    assert.equal(img.headers.get('x-robots-tag'), 'noindex, nofollow, noarchive')
    assert.equal(img.headers.get('content-type'), 'image/png')
    const avif = await s.send(`/s/${code}/img/c.avif`, 'GET', undefined, anon)
    assert.equal(avif.status, 200)
    assert.equal(avif.headers.get('content-type'), 'image/avif')
    for (const p of ['/s/../api/library', `/s/${code}/../../api/library`, '/s/%2e%2e/api/library']) {
      const r = await s.raw(p)
      assert.ok(!r.body.includes('"items"'), p)
      assert.notEqual(r.status, 200, p)
    }
  })

  await t.test('robots.txt', async () => {
    const r = await s.send('/robots.txt', 'GET', undefined, anon)
    assert.equal(r.status, 200)
    assert.equal(await r.text(), ROBOTS)
  })

  await t.test('epub can be shared too (audio-only cannot: see guest-epub.test.ts)', async () => {
    assert.ok(epub, 'epub fixture scanned')
    const r = await s.send(`/api/share/${epub}`, 'PUT', { marks: true, notes: true, s2t: false })
    assert.equal(r.status, 200)
    const { code: epubCode } = await r.json()
    assert.match(epubCode, /^[A-Za-z0-9_-]{22}$/)
    await s.api(`/api/shares/${epubCode}`, 'DELETE')
    assert.equal((await s.send('/api/share/no-such-id', 'PUT', { marks: true, notes: true, s2t: false })).status, 404)
  })

  await t.test('skips unresolved marks', async () => {
    writeFileSync(s.file, ARTICLE.replace('第二段會被改掉的句子。', '這段已經整個換掉了。'))
    await s.api('/api/rescan', 'POST')
    const next = (await s.scanned(md)).md
    const projected = await s.api(`/api/marks/${next}?s2t=0`)
    assert.deepEqual(projected.map((m: any) => m.unresolved).sort(), [false, true], '真的造出一筆找不到原位的劃線')
    await s.api(`/api/share/${md}`, 'PUT', { marks: true, notes: true, s2t: false })
    const marks = await (await s.send(`/s/${code}/marks`, 'GET', undefined, anon)).json()
    assert.equal(marks.length, 1, '只剩找得到位置的那段')
    assert.equal(marks[0].note, '祕密備註<script>"', '帶備註確實開著')
    assert.ok(!JSON.stringify(marks).includes('失效劃線的備註'), '找不到原位的劃線，備註也不出現')
    assert.ok((await (await s.send(`/s/${code}/md`, 'GET', undefined, anon)).json()).html.includes('這段已經整個換掉了'))
    const list = await s.api('/api/shares')
    assert.equal(list.length, 1)
    assert.equal(list[0].code, code)
    assert.equal(list[0].item, next)
    assert.equal((await s.api(`/api/share/${next}`)).code, code)
  })

  await t.test('close then reopen gets a new code', async () => {
    assert.deepEqual(await s.api(`/api/shares/${code}`, 'DELETE'), { ok: true })
    const r = await s.send(`/s/${code}`, 'GET', undefined, anon)
    assert.equal(r.status, 404)
    assert.equal(r.headers.get('cache-control'), 'no-store')
    assert.ok((await r.text()).includes('這個分享已關閉或不存在'))
    assert.equal((await s.send(`/s/${code}/img/a.png`, 'GET', undefined, anon)).status, 404)
    assert.deepEqual(await s.api('/api/shares'), [])
    assert.deepEqual(await s.api(`/api/shares/${code}`, 'DELETE'), { ok: false })
    const item = (await s.api('/api/library')).items.find((i: any) => i.kind === 'md').id
    const reopened = await s.api(`/api/share/${item}`, 'PUT', { marks: true, notes: false, s2t: false })
    assert.notEqual(reopened.code, code)
  })

  await t.test('article file gone before rescan gives 404, not 500', async () => {
    const item = (await s.api('/api/library')).items.find((i: any) => i.kind === 'md').id
    const live = (await s.api(`/api/share/${item}`)).code
    rmSync(s.file)
    for (const p of [`/s/${live}`, `/s/${live}/img/a.png`]) {
      const r = await s.send(p, 'GET', undefined, anon)
      assert.equal(r.status, 404, p)
      assert.equal(r.headers.get('cache-control'), 'no-store')
      assert.equal(r.headers.get('x-robots-tag'), 'noindex, nofollow, noarchive')
      assert.ok((await r.text()).includes('這個分享已關閉或不存在'))
    }
  })
})

test('share routes: no publicBase hides management API', async (t) => {
  const s = await start(t, ({ articles }) => `users:
  a@example.com: me
sources:
  - { type: md, path: ${articles} }
`)
  const { md } = await s.scanned()
  assert.equal((await s.api('/api/me')).publicBase, null)
  assert.equal((await s.send(`/api/share/${md}`)).status, 404)
  assert.equal((await s.send(`/api/share/${md}`, 'PUT', { marks: true, notes: true, s2t: false })).status, 404)
  assert.equal((await s.send('/api/shares')).status, 404)
  // 拿掉 publicBase＝全部分享停用：之前建的分享網址也打不開
  const db = new Database(join(s.data, 'user.db'))
  const code = 'D'.repeat(22)
  db.prepare('insert into shares(code, user, item, marks, notes, s2t, created) values (?, ?, ?, 1, 1, 0, 1)').run(code, 'me', md)
  db.close()
  for (const p of [`/s/${code}`, `/s/${code}/img/a.png`]) {
    const r = await s.send(p, 'GET', undefined, {})
    assert.equal(r.status, 404, p)
    assert.equal(r.headers.get('cache-control'), 'no-store')
    assert.ok((await r.text()).includes('這個分享已關閉或不存在'))
  }
})
