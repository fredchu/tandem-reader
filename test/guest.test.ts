import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { createServer } from 'node:net'
import { request } from 'node:http'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import Database from 'better-sqlite3'
import { Converter } from 'opencc-js'
import { htmlMarkIndex } from '../server/marks.ts'
import { indexWords } from '../shared/mark-index.ts'
import { guestArticle, sharePage } from '../server/share-page.ts'
import { GUEST_CSP, ROBOTS, describe, firstImage, guestItem, guestMarks as marksOf, guestPage, mdChapter } from '../server/guest.ts'

// 文章只有一章：第 0 章
const guestMarks = (rows: Parameters<typeof marksOf>[0], a: ReturnType<typeof guestArticle>, o: Parameters<typeof marksOf>[2]) => marksOf(rows, new Map([[0, mdChapter(a, o.convert)]]), o)

const convert = Converter({ from: 'cn', to: 'twp' })
const code = 'G'.repeat(22)
// 前端數字的方式：收到的 HTML 照分享設定轉繁，再跳過 data-ui 數
const client = (html: string, s2t: boolean) => htmlMarkIndex(html, s2t ? convert : undefined).T
const stored = (o: Partial<{ ch: number; start: number; end: number; quote: string; note: string | null; unresolved: boolean }>) =>
  ({ ch: 0, start: 0, end: 0, quote: '', note: null, unresolved: false, ...o })
const pos = (html: string, quote: string, s2t = false) => {
  const T = htmlMarkIndex(html, s2t ? convert : undefined).T
  const start = T.indexOf(indexWords(quote))
  assert.ok(start >= 0, quote)
  return { start, end: start + indexWords(quote).length }
}

test('guest marks land on the right words after svg text and inserted link text', () => {
  const html = '<p>前言</p><svg><text>圖裡的字</text></svg><p><img src="https://cdn.example.com/x.png"></p><p><a href="https://cdn.example.com/y"><img src="https://cdn.example.com/z.png"></a>後文要劃線</p>'
  const a = guestArticle(html, { code, domains: [], convert: null })
  assert.ok(a.html.includes('<a data-ui href="https://cdn.example.com/x.png" target="_blank" rel="noreferrer noopener">查看原圖</a>'), a.html)
  assert.ok(a.html.includes('<span data-ui>〔圖片〕</span>'), a.html)
  assert.ok(!a.html.includes('圖裡的字'))
  const marks = guestMarks([
    stored({ ...pos(html, '後文要劃線'), quote: '後文要劃線', note: '備註' }),
    stored({ ...pos(html, '圖裡的字'), quote: '圖裡的字', note: '丟掉的' }),
  ], a, { marks: true, notes: true, convert: null })
  assert.equal(marks.length, 1, '落在被丟掉內容裡的劃線不送')
  assert.equal(client(a.html, false).slice(marks[0].start, marks[0].end), indexWords('後文要劃線'))
  assert.equal(marks[0].note, '備註')
})

test('guest marks follow s2t that changes word length', () => {
  const html = '<p>前面简体内存很大，后面还有。</p>'
  const raw = pos(html, '内存很大')
  // Fred 劃線時沒開簡轉繁、分享時開了：位置要用引文重找
  const on = guestArticle(html, { code, domains: [], convert })
  const marks = guestMarks([stored({ ...raw, quote: '内存很大' })], on, { marks: true, notes: false, convert })
  assert.equal(marks.length, 1)
  assert.equal(client(on.html, true).slice(marks[0].start, marks[0].end), indexWords('記憶體很大'))
  // 劃線時開著、分享也開著：原位置就對
  const conv = pos(html, '記憶體很大', true)
  const same = guestMarks([stored({ ...conv, quote: '記憶體很大' })], on, { marks: true, notes: false, convert })
  assert.deepEqual(same.map((m) => [m.start, m.end]), [[conv.start, conv.end]])
  // 送出去的是原文，前端自己轉
  assert.ok(on.html.includes('内存'))
})

test('guest marks drop what must not leave', () => {
  const html = '<p>甲乙丙丁戊己庚辛</p>'
  const a = guestArticle(html, { code, domains: [], convert: null })
  const rows = [
    stored({ ...pos(html, '甲乙'), quote: '甲乙', note: '祕密' }),
    stored({ ...pos(html, '丙丁'), quote: '丙丁', note: null }),
    stored({ ...pos(html, '戊己'), quote: '戊己', note: 'x', unresolved: true }),
    stored({ start: 6, end: 8, quote: '找不到的字', note: 'y' }),
  ]
  const on = guestMarks(rows, a, { marks: true, notes: true, convert: null })
  assert.deepEqual(on, [{ ch: 0, start: 0, end: 2, quote: '甲乙', note: '祕密' }, { ch: 0, start: 2, end: 4, quote: '丙丁' }])
  const noNotes = guestMarks(rows, a, { marks: true, notes: false, convert: null })
  assert.deepEqual(noNotes, [{ ch: 0, start: 0, end: 2, quote: '甲乙' }, { ch: 0, start: 2, end: 4, quote: '丙丁' }])
  for (const m of noNotes) assert.deepEqual(Object.keys(m).sort(), ['ch', 'end', 'quote', 'start'])
  assert.deepEqual(guestMarks(rows, a, { marks: false, notes: true, convert: null }), [])
})

test('guest md keeps the share page rules', () => {
  const html = '<p style="color:red" onclick="x()">內文<a href="https://news.example.com/x">退訂</a><a href="https://ok.example.com/" target="_self" rel="opener">好連結</a></p><script>alert(1)</script><form><input></form><iframe src="https://evil.example.com"></iframe><p><img src="/api/img/a.png"></p>'
  const a = guestArticle(html, { code, domains: ['news.example.com'], convert: null })
  for (const bad of ['style=', 'onclick', '<script', '<form', '<input', '<iframe', 'news.example.com', '/api/', 'rel="opener"', '_self']) assert.ok(!a.html.includes(bad), bad)
  assert.ok(a.html.includes('<a href="https://ok.example.com/" target="_blank" rel="noreferrer noopener">好連結</a>'), a.html)
  assert.ok(a.html.includes('退訂'))
  assert.ok(a.html.includes(`src="/s/${code}/img/a.png"`))
})

test('guest item has exactly the allowed fields', () => {
  const meta = JSON.stringify({ subs: [{ title: '小标', id: 'h-1' }], bilingual: false, imageBook: false, simplified: true, description: '私人', sourceUrl: 'https://news.example.com/me' })
  const it = guestItem({ title: '简体标题', author: '作者', lang: 'zh', meta }, { marks: true, notes: false, s2t: true })
  assert.deepEqual(Object.keys(it).sort(), ['audio', 'author', 'bilingual', 'chapters', 'cover', 'imageBook', 'kind', 'lang', 'progress', 'realKind', 'settings', 'share', 'simplified', 'title'])
  assert.equal(it.kind, 'md')
  assert.equal(it.realKind, 'md')
  assert.equal(it.audio, null)
  assert.equal(it.cover, null)
  assert.equal(it.progress, null)
  assert.deepEqual(it.settings, { s2t: true })
  assert.deepEqual(it.share, { marks: true, notes: false })
  assert.equal(it.title, '簡體標題')
  assert.deepEqual(it.chapters, [{ title: '簡體標題', chars: 0, subs: [{ title: '小標', id: 'h-1' }] }])
  const off = guestItem({ title: '简体', author: '', lang: 'zh', meta: '{}' }, { marks: false, notes: false, s2t: false })
  assert.equal(off.title, '简体')
  assert.deepEqual(off.chapters, [{ title: '简体', chars: 0 }])
})

test('preview description skips private and interface text', () => {
  const html = [
    '<h1>文章標題</h1>',
    '<p><a data-ui href="https://cdn.example.com/x.png">查看原圖</a></p>',
    '<p>在瀏覽器開啟這封信。</p>',
    '<p>這封信寄給 news.example.com 的訂戶。</p>',
    '<p>第一句正常。聯絡我 me@example.com 謝謝。網址 https://x.example.com/a 在這。第二句也正常！</p>',
    '<p>退訂請點這裡。</p>',
  ].join('')
  const d = describe(html, { title: '文章標題', domains: ['news.example.com'], convert: null })
  assert.equal(d, '第一句正常。第二句也正常！')
  const long = describe(`<p>${'長'.repeat(300)}</p>`, { title: 'x', domains: [], convert: null })
  assert.equal([...long].length, 121)
  assert.ok(long.endsWith('…'))
  assert.equal(describe('<p>简体内存</p>', { title: 'x', domains: [], convert }), '簡體記憶體')
})

test('preview image picks the first supported local image', () => {
  const html = `<p><img src="https://cdn.example.com/a.png"><img src="/s/${code}/img/c.avif"><img src="/s/${code}/img/d.svg"><img src="/s/${code}/img/b%20b.webp"><img src="/s/${code}/img/e.png"></p>`
  assert.equal(firstImage(html, code, () => true), `/s/${code}/img/b%20b.webp`)
  assert.equal(firstImage(html, code, (n) => n === 'e.png'), `/s/${code}/img/e.png`)
  assert.equal(firstImage('<p>沒有圖</p>', code, () => true), null)
})

const INDEX = `<!doctype html>
<html lang="zh-Hant">
  <head>
    <meta charset="UTF-8" />
    <meta name="apple-mobile-web-app-title" content="並讀" />
    <link rel="manifest" href="/manifest.webmanifest" crossorigin="use-credentials" />
    <link rel="icon" href="/favicon.svg" type="image/svg+xml" />
    <link rel="apple-touch-icon" href="/icon-180.png" />
    <title>並讀 Tandem</title>
    <script type="module" crossorigin src="./assets/index-ab.js"></script>
  </head>
  <body><div id="app"></div></body>
</html>
`

test('guest page rewrites the shell and escapes preview fields', () => {
  const nasty = '標題"><script>alert(1)</script>'
  const out = guestPage(INDEX, { code, publicBase: 'https://read.example.com', title: nasty, author: 'A&B', description: '描述"<', image: null, locale: 'zh_TW' })
  assert.ok(!out.includes('manifest'))
  assert.ok(!out.includes('apple-touch-icon'))
  assert.ok(!out.includes('href="/favicon.svg"'))
  assert.ok(out.includes('<link rel="icon" href="/s/favicon.svg" type="image/svg+xml">'))
  assert.ok(out.includes(`<meta name="tandem-guest" content="${code}">`))
  assert.ok(out.includes('<title>標題&quot;&gt;&lt;script&gt;alert(1)&lt;/script&gt;｜A&amp;B</title>'), out)
  assert.equal(out.match(/<script/g)?.length, 1, '只剩自家程式那一個')
  assert.ok(out.includes('./assets/index-ab.js'))
  for (const f of [
    '<meta property="og:title" content="標題&quot;&gt;&lt;script&gt;alert(1)&lt;/script&gt;｜A&amp;B">',
    '<meta name="twitter:title" content="標題&quot;&gt;&lt;script&gt;alert(1)&lt;/script&gt;｜A&amp;B">',
    '<meta property="og:description" content="描述&quot;&lt;">',
    '<meta name="description" content="描述&quot;&lt;">',
    '<meta name="twitter:description" content="描述&quot;&lt;">',
    `<meta property="og:url" content="https://read.example.com/s/${code}">`,
    '<meta property="og:type" content="article">',
    '<meta property="og:site_name" content="並讀">',
    '<meta property="og:locale" content="zh_TW">',
    '<meta property="og:image" content="https://read.example.com/s/og.png">',
    '<meta property="og:image:width" content="1200">',
    '<meta property="og:image:height" content="630">',
    '<meta name="twitter:card" content="summary_large_image">',
    '<meta name="twitter:image" content="https://read.example.com/s/og.png">',
    '<meta property="article:author" content="A&amp;B">',
    '<meta name="robots" content="noindex, nofollow, noarchive">',
  ]) assert.ok(out.includes(f), f)
  const img = guestPage(INDEX, { code, publicBase: 'https://read.example.com', title: 't', author: '', description: '', image: `/s/${code}/img/a.png`, locale: 'en_US' })
  assert.ok(img.includes(`<meta property="og:image" content="https://read.example.com/s/${code}/img/a.png">`))
  assert.ok(!img.includes('og:image:width'))
  assert.ok(!img.includes('article:author'))
  assert.ok(!img.includes('name="description"'), '沒有描述就不放')
  assert.ok(img.includes('<meta property="og:locale" content="en_US">'))
})

test('guest page also strips relative shell links', () => {
  const rel = INDEX.replace('href="/manifest.webmanifest"', 'href="./manifest.webmanifest"').replace('href="/favicon.svg"', 'href="./favicon.svg"').replace('href="/icon-180.png"', 'href="./icon-180.png"')
  assert.notEqual(rel, INDEX)
  const out = guestPage(rel, { code, publicBase: 'https://read.example.com', title: 't', author: '', description: '', image: null, locale: 'zh_TW' })
  for (const bad of ['manifest', 'apple-touch-icon', './favicon.svg', 'icon-180']) assert.ok(!out.includes(bad), bad)
  assert.equal(out.match(/rel="icon"/g)?.length, 1)
  assert.ok(out.includes('<link rel="icon" href="/s/favicon.svg" type="image/svg+xml">'))
})

test('robots.txt lets preview bots read /s/ only', () => {
  const bots = ['Twitterbot', 'facebookexternalhit', 'Facebot', 'Discordbot', 'TelegramBot', 'Slackbot', 'LinkedInBot', 'Applebot', 'WhatsApp']
  const expected = [...bots.flatMap((b) => [`User-agent: ${b}`, 'Allow: /s/', 'Disallow: /', '']), 'User-agent: *', 'Disallow: /', ''].join('\n')
  assert.equal(ROBOTS, expected)
})

// ---------- 走真的伺服器 ----------
const LOGIN = { 'Tailscale-User-Login': 'a@example.com' }
const anon = {} as Record<string, string>
const ARTICLE = `---
title: 訪客測試
author: 測試作者
---
# 訪客測試

這是第一段，會出現在預覽描述裡。

<svg><text>圖裡有字</text></svg>

![外](https://cdn.example.com/ext.png)

![圖](https://cdn.example.com/a.png)

後面這一句要劃線。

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

async function start(t: any, o: { publicBase?: boolean; dist?: boolean } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'tandem-guest-'))
  const articles = join(dir, 'articles'), images = join(dir, 'images'), data = join(dir, 'data'), dist = join(dir, 'dist')
  for (const d of [articles, images, data, dist, join(dist, 'assets')]) mkdirSync(d)
  const file = join(articles, 'post.md')
  writeFileSync(file, ARTICLE)
  writeFileSync(join(images, 'a.png'), 'PNG-A')
  writeFileSync(join(images, 'map.json'), JSON.stringify({ 'https://cdn.example.com/a.png': 'a.png' }))
  if (o.dist !== false) {
    writeFileSync(join(dist, 'index.html'), INDEX)
    writeFileSync(join(dist, 'assets', 'index-ab.js'), 'console.log(1)')
    writeFileSync(join(dist, 'assets', 'font-cd.woff2'), 'WOFF2')
    writeFileSync(join(dist, 'favicon.svg'), '<svg/>')
    writeFileSync(join(dist, 'og.png'), 'PNG-OG')
    writeFileSync(join(dist, 'sw.js'), 'self')
  }
  const config = join(dir, 'tandem.yaml')
  writeFileSync(config, `users:
  a@example.com: me
${o.publicBase === false ? '' : 'publicBase: https://read.example.com/\n'}shareStripDomains: [news.example.com]
images: ${images}
sources:
  - { type: md, path: ${articles} }
`)
  const url = `http://127.0.0.1:${await freePort()}`
  const child = spawn(process.execPath, ['--experimental-strip-types', 'server/main.ts'], {
    env: { PATH: process.env.PATH, HOME: dir, TANDEM_DATA: data, TANDEM_CONFIG: config, TANDEM_DIST: dist, HOST: '127.0.0.1', PORT: new URL(url).port, TANDEM_SMB_CACHE_SETTLE_MS: '100' },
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
  const until = Date.now() + 30_000
  let md = ''
  while (!md && Date.now() < until) {
    if (child.exitCode !== null) assert.fail(output)
    try {
      const status = await send('/api/status').then((r) => r.json())
      if (status.count && !status.scan.running) md = (await api('/api/library')).items.find((i: any) => i.kind === 'md')?.id ?? ''
    } catch { /* 還在啟動 */ }
    if (!md) await new Promise((resolve) => setTimeout(resolve, 100))
  }
  assert.ok(md, `scan timeout: ${output}`)
  // 原樣送出路徑（fetch 會先把 .. 收掉）
  const raw = (path: string, method = 'GET') => new Promise<{ status: number; body: string; headers: Record<string, any> }>((ok, fail) => {
    const u = new URL(url)
    const req = request({ host: u.hostname, port: u.port, path, method }, (res) => {
      let body = ''
      res.on('data', (b) => { body += b }); res.on('end', () => ok({ status: res.statusCode!, body, headers: res.headers }))
    })
    req.on('error', fail); req.end()
  })
  return { file, data, md, send, api, raw }
}

const SHARE_HEADERS: [string, string][] = [['cache-control', 'no-store'], ['x-robots-tag', 'noindex, nofollow, noarchive'], ['x-content-type-options', 'nosniff'], ['referrer-policy', 'no-referrer']]
const headersOk = (r: { headers: Headers } | { headers: Record<string, any> }, label: string) => {
  for (const [k, v] of SHARE_HEADERS) {
    const got = r.headers instanceof Headers ? r.headers.get(k) : r.headers[k]
    assert.equal(got, v, `${label} ${k}`)
  }
}
const snapshot = (data: string) => {
  const out: Record<string, unknown> = {}
  for (const name of ['user.db', 'catalog.db']) {
    const db = new Database(join(data, name), { readonly: true })
    for (const { name: table } of db.prepare("select name from sqlite_master where type = 'table' order by name").all() as { name: string }[]) {
      out[`${name}.${table}`] = db.prepare(`select * from "${table}"`).all()
    }
    db.close()
  }
  return out
}

test('guest routes', async (t) => {
  const s = await start(t)
  const html = (await s.api(`/api/md/${s.md}`)).html
  const T = htmlMarkIndex(html).T
  const mark = async (quote: string, note: string | null) => {
    const q = indexWords(quote)
    const start = T.indexOf(q)
    assert.ok(start >= 0, quote)
    return (await s.api('/api/marks', 'POST', { item: s.md, ch: 0, start, end: start + q.length, quote, note, color: 'line' })).id
  }
  await mark('後面這一句要劃線。', '公開備註')
  await mark('這是第一段', null)
  const gone = await mark('會出現在預覽', '刪掉的備註')
  await s.api(`/api/marks/${gone}`, 'DELETE')
  const db = new Database(join(s.data, 'user.db'))
  db.prepare("insert into marks (id, user, item, ch, start, end, quote, note, color, created, updated) values ('other', 'someone', ?, 0, 0, 2, '這是', '別人的備註', 'line', 1, 1)").run(s.md)
  db.close()
  const code: string = (await s.api(`/api/share/${s.md}`, 'PUT', { marks: true, notes: true, s2t: false })).code

  await t.test('page is the reader shell with preview fields', async () => {
    const r = await s.send(`/s/${code}`, 'GET', undefined, anon)
    assert.equal(r.status, 200)
    headersOk(r, 'page')
    assert.equal(r.headers.get('content-security-policy'), GUEST_CSP)
    assert.equal(GUEST_CSP, "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self'; font-src 'self'; connect-src 'self'; media-src 'none'; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'")
    assert.match(r.headers.get('content-type') ?? '', /text\/html/)
    const body = await r.text()
    assert.ok(body.includes(`<meta name="tandem-guest" content="${code}">`))
    assert.ok(body.includes('<div id="app"></div>'))
    assert.ok(!body.includes('manifest') && !body.includes('apple-touch-icon'))
    assert.ok(body.includes(`<meta property="og:url" content="https://read.example.com/s/${code}">`))
    assert.ok(body.includes(`<meta property="og:image" content="https://read.example.com/s/${code}/img/a.png">`), '第一張本站圖')
    assert.ok(body.includes('<meta property="og:description" content="這是第一段，會出現在預覽描述裡。'))
    assert.ok(!body.includes('公開備註') && !body.includes('news.example.com'))
    const head = await s.send(`/s/${code}`, 'HEAD', undefined, anon)
    assert.equal(head.status, 200)
    headersOk(head, 'HEAD')
  })

  await t.test('og:url ignores the request host', async () => {
    const r = await s.raw(`/s/${code}`)
    assert.ok(!r.body.includes('127.0.0.1'))
  })

  await t.test('item has only the allowed fields', async () => {
    const r = await s.send(`/s/${code}/item`, 'GET', undefined, anon)
    assert.equal(r.status, 200)
    headersOk(r, 'item')
    const it = await r.json()
    assert.deepEqual(Object.keys(it).sort(), ['audio', 'author', 'bilingual', 'chapters', 'cover', 'imageBook', 'kind', 'lang', 'progress', 'published', 'realKind', 'settings', 'share', 'simplified', 'title'])
    assert.equal(it.title, '訪客測試')
    assert.equal(it.kind, 'md')
    assert.ok(!JSON.stringify(it).includes(s.md), '不給真的書 id')
  })

  await t.test('md is sanitized and marks line up with it', async () => {
    const r = await s.send(`/s/${code}/md`, 'GET', undefined, anon)
    assert.equal(r.status, 200)
    headersOk(r, 'md')
    const { html: guest } = await r.json()
    for (const bad of ['/api/', 'news.example.com', '圖裡有字', '<svg']) assert.ok(!guest.includes(bad), bad)
    assert.ok(guest.includes('data-ui') && guest.includes('查看原圖'))
    assert.ok(guest.includes(`/s/${code}/img/a.png`))
    const marks = await (await s.send(`/s/${code}/marks`, 'GET', undefined, anon)).json()
    const T1 = htmlMarkIndex(guest).T
    assert.deepEqual(marks.map((m: any) => T1.slice(m.start, m.end)).sort(), [indexWords('後面這一句要劃線。'), indexWords('這是第一段')].sort())
    assert.deepEqual(marks.map((m: any) => m.note).filter(Boolean), ['公開備註'])
    const text = JSON.stringify(marks)
    for (const bad of ['刪掉的備註', '別人的備註', '"id"', 'origin', 'user']) assert.ok(!text.includes(bad), bad)
    // 引文是從分享出去的文字切的：從第一個到最後一個算數的字（句尾標點不算在劃線範圍裡）
    assert.deepEqual(marks.map((m: any) => m.quote).sort(), ['後面這一句要劃線', '這是第一段'].sort())
  })

  await t.test('share toggles decide what marks carry', async () => {
    await s.api(`/api/share/${s.md}`, 'PUT', { marks: true, notes: false, s2t: false })
    const noNotes = await (await s.send(`/s/${code}/marks`, 'GET', undefined, anon)).json()
    assert.equal(noNotes.length, 2)
    assert.ok(noNotes.every((m: any) => !('note' in m)))
    assert.deepEqual((await (await s.send(`/s/${code}/item`, 'GET', undefined, anon)).json()).share, { marks: true, notes: false })
    await s.api(`/api/share/${s.md}`, 'PUT', { marks: false, notes: true, s2t: false })
    assert.deepEqual(await (await s.send(`/s/${code}/marks`, 'GET', undefined, anon)).json(), [])
    await s.api(`/api/share/${s.md}`, 'PUT', { marks: true, notes: true, s2t: false })
  })

  await t.test('fixed files and assets', async () => {
    for (const [p, body, type] of [['/s/favicon.svg', '<svg/>', 'image/svg+xml'], ['/s/og.png', 'PNG-OG', 'image/png'], ['/s/assets/index-ab.js', 'console.log(1)', 'text/javascript'], ['/s/assets/font-cd.woff2', 'WOFF2', 'font/woff2']]) {
      const r = await s.send(p, 'GET', undefined, anon)
      assert.equal(r.status, 200, p)
      assert.equal(await r.text(), body, p)
      assert.equal(r.headers.get('content-type'), type, p)
      headersOk(r, p)
    }
    for (const p of ['/s/assets/..%2Findex.html', '/s/assets/%2e%2e/sw.js', '/s/assets/../sw.js', '/s/assets/%5c..%5csw.js', '/s/assets/a%00.js', '/s/assets/sw.js', '/s/assets/index.html', '/s/assets/missing.js', '/s/assets/', '/s/assets', '/s/assets/x/y.js']) {
      const r = await s.raw(p)
      assert.equal(r.status, 404, p)
      assert.ok(!r.body.includes('<div id="app"') && !r.body.includes('self'), p)
      headersOk(r, p)
    }
    // 沒編碼的反斜線：Node 在進到程式前就回 400，一樣拿不到東西
    const bs = await s.raw('/s/assets/..\\sw.js')
    assert.ok(bs.status === 400 || bs.status === 404, String(bs.status))
    assert.ok(!bs.body.includes('self'))
  })

  await t.test('only GET and HEAD anywhere under /s', async () => {
    for (const p of [`/s/${code}`, `/s/${code}/item`, `/s/${code}/md`, `/s/${code}/marks`, `/s/${code}/img/a.png`, '/s/favicon.svg', '/s/og.png', '/s/assets/index-ab.js', '/s', '/s/']) {
      for (const m of ['POST', 'PUT', 'DELETE', 'PATCH']) {
        const r = await s.send(p, m, {}, anon)
        assert.equal(r.status, 405, `${m} ${p}`)
        assert.equal(r.headers.get('allow'), 'GET, HEAD')
      }
    }
  })

  await t.test('/s and /s/ never fall into the main shell', async () => {
    for (const p of ['/s', '/s/', `/s/${code}/`]) {
      const r = await s.raw(p)
      assert.equal(r.status, 404, p)
      assert.ok(!r.body.includes('<div id="app"'), p)
      headersOk(r, p)
    }
  })

  await t.test('robots.txt', async () => {
    const r = await s.send('/robots.txt', 'GET', undefined, anon)
    assert.equal(await r.text(), ROBOTS)
  })

  await t.test('reading writes nothing, even for an article without a catalog number', async () => {
    const w = new Database(join(s.data, 'user.db'))
    w.prepare('delete from catno').run()
    w.close()
    const before = snapshot(s.data)
    for (const p of [`/s/${code}`, `/s/${code}/item`, `/s/${code}/md`, `/s/${code}/marks`, `/s/${code}/img/a.png`, '/s/favicon.svg', '/s/assets/index-ab.js']) {
      assert.equal((await s.send(p, 'GET', undefined, anon)).status, 200, p)
    }
    assert.deepEqual(snapshot(s.data), before)
  })

  await t.test('every invalid case gives the same 404 on every entry', async () => {
    const reference = await s.raw(`/s/${'Z'.repeat(22)}`)
    assert.equal(reference.status, 404)
    const same = async (p: string) => {
      const r = await s.raw(p)
      assert.equal(r.status, 404, p)
      assert.equal(r.body, reference.body, p)
      assert.equal(r.headers['content-type'], reference.headers['content-type'], p)
      headersOk(r, p)
      assert.ok(!r.body.includes('og:') && !r.body.includes('訪客測試'), p)
    }
    const entries = (c: string) => [`/s/${c}`, `/s/${c}/item`, `/s/${c}/md`, `/s/${c}/marks`]
    for (const c of ['short', 'bad*code!', `${'A'.repeat(22)}`]) for (const p of entries(c)) await same(p)
    // 非 md：直接塞一筆指向不存在書目的分享
    const w = new Database(join(s.data, 'user.db'))
    w.prepare("insert into shares(code, user, item, marks, notes, s2t, created) values (?, 'me', 'no-such-item', 1, 1, 0, 1)").run('N'.repeat(22))
    w.close()
    for (const p of entries('N'.repeat(22))) await same(p)
    // 已關
    await s.api(`/api/shares/${code}`, 'DELETE')
    for (const p of entries(code)) await same(p)
    // 檔被刪
    const live = (await s.api(`/api/share/${s.md}`, 'PUT', { marks: true, notes: true, s2t: false })).code
    assert.equal((await s.send(`/s/${live}/item`, 'GET', undefined, anon)).status, 200)
    rmSync(s.file)
    for (const p of entries(live)) await same(p)
  })
})

test('guest routes: no publicBase closes everything, no build gives 503', async (t) => {
  const s = await start(t, { publicBase: false })
  const w = new Database(join(s.data, 'user.db'))
  const c = 'D'.repeat(22)
  w.prepare("insert into shares(code, user, item, marks, notes, s2t, created) values (?, 'me', ?, 1, 1, 0, 1)").run(c, s.md)
  w.close()
  const reference = await s.raw(`/s/${'Z'.repeat(22)}`)
  for (const p of [`/s/${c}`, `/s/${c}/item`, `/s/${c}/md`, `/s/${c}/marks`]) {
    const r = await s.raw(p)
    assert.equal(r.status, 404, p)
    assert.equal(r.body, reference.body, p)
  }

  const nb = await start(t, { dist: false })
  const code = (await nb.api(`/api/share/${nb.md}`, 'PUT', { marks: true, notes: true, s2t: false })).code
  const r = await nb.raw(`/s/${code}`)
  assert.equal(r.status, 503)
  assert.ok(!r.body.includes('/tmp') && !r.body.includes('tandem-guest-'), r.body)
  headersOk(r, '503')
  assert.equal((await nb.send(`/s/${code}/item`, 'GET', undefined, anon)).status, 200)
})

test('guest routes: no publicBase hides fixed files and bundled assets', async (t) => {
  const s = await start(t, { publicBase: false })
  const reference = await s.raw('/s/')
  for (const p of ['/s/favicon.svg', '/s/og.png', '/s/assets/index-ab.js', '/s/assets/font-cd.woff2']) {
    const r = await s.raw(p)
    assert.equal(r.status, 404, p)
    assert.equal(r.body, reference.body, p)
    headersOk(r, p)
  }
})

test('guest page keeps multiline titles on one line in preview attributes', () => {
  const out = guestPage(INDEX, {
    code, publicBase: 'https://read.example.com', title: '甲\r乙\n丙\r\n丁', author: '', description: '', image: null, locale: 'zh_TW',
  })
  for (const key of ['og:title', 'og:image:alt', 'twitter:title']) {
    assert.ok(out.includes(`"${key}" content="甲 乙 丙 丁">`), key)
  }
})

test('guest page title skips the author when missing or already in the title', () => {
  const page = (title: string, author: string) => guestPage(INDEX, { code, publicBase: 'https://read.example.com', title, author, description: '', image: null, locale: 'zh_TW' })
  assert.ok(page('書', '').includes('<meta property="og:title" content="書">'))
  assert.ok(page('阿明週報第3期', '阿明').includes('<meta property="og:title" content="阿明週報第3期">'))
})

test('preview description skips short opening greetings after newsletter headers', () => {
  const options = { title: '週報', domains: [], convert: null }
  for (const greeting of ['Dear Alex Doe,', 'Hi Alex:', 'HELLO <strong>Alex Doe</strong>，', '親愛的阿明：', '亲爱的 Alex，', 'Dear ' + 'A'.repeat(34) + ',']) {
    const html = `<h1>週報</h1><p>在瀏覽器開啟</p><p>${greeting}</p><p>本週重點。</p>`
    assert.equal(describe(html, options), '本週重點。', greeting)
  }
  assert.equal(describe('<p>Dear Alex Doe,</p>', options), '')
  assert.equal(describe('<p>範例。</p><p>Dear Alex Doe,</p>', options), '範例。 Dear Alex Doe,')
  for (const text of ['History of reading:', 'Hello World。', 'Dear ' + 'A'.repeat(35) + ',']) {
    assert.equal(describe(`<p>${text}</p>`, options), text)
  }
})

test('preview description keeps the first sentence after a greeting and br in one paragraph', () => {
  const options = { title: '週報', domains: [], convert: null }
  const body = '2026 年 8 月中旬，華爾街日報…'
  const html = `<p><strong>Dear Alex Doe,</strong><br>${body}</p>`
  assert.equal(describe(html, options), body)
  assert.equal(describe(`<p>前言。</p>${html}`, options), `前言。 Dear Alex Doe,${body}`)
  assert.equal(describe(`<p>Hi Alex<br>${body}</p>`, options), `Hi Alex${body}`)
})

test('guest md drops the opening newsletter greeting; marks after it keep 0 offset', () => {
  const body = '2026 年 8 月中旬，華爾街日報報導了這件事。'
  const cases = [
    `<p><strong>Dear Alex Doe,</strong><br>${body}</p><p>後面這段要劃線。</p>`,
    `<h1>週報</h1><p>在瀏覽器開啟</p><p>親愛的 Alex Doe：</p><p>${body}</p><p>後面這段要劃線。</p>`,
    `<p>Hi Alex:</p><p>${body}</p><p>後面這段要劃線。</p>`,
  ]
  for (const html of cases) {
    const name = html.includes('Doe') ? 'Alex Doe' : 'Alex'
    const a = guestArticle(html, { code, domains: [], convert: null })
    assert.ok(!a.html.includes('Alex'), a.html)
    assert.ok(a.html.includes('2026 年 8 月中旬'), a.html)
    const marks = guestMarks([
      stored({ ...pos(html, '8 月中旬'), quote: '8 月中旬' }),
      stored({ ...pos(html, '後面這段要劃線'), quote: '後面這段要劃線', note: '備註' }),
      stored({ ...pos(html, name), quote: name }),
    ], a, { marks: true, notes: true, convert: null })
    assert.deepEqual(marks.map((m) => m.quote), ['8 月中旬', '後面這段要劃線'], '落在稱呼上的劃線不送')
    for (const m of marks) assert.equal(client(a.html, false).slice(m.start, m.end), indexWords(m.quote), html)
  }
  // 不算稱呼的照留
  for (const html of ['<p>範例。</p><p>Dear Alex Doe,</p>', '<p>History of reading:</p>', `<p>Dear ${'A'.repeat(35)},</p>`, '<p>Hello World。</p>']) {
    const a = guestArticle(html, { code, domains: [], convert: null })
    assert.equal(htmlMarkIndex(a.html).T, htmlMarkIndex(html).T, html)
  }
})

test('logged-in share page keeps the greeting (only the guest copy drops it)', () => {
  const html = sharePage({ code, title: '週報', author: null, html: '<p><strong>Dear Alex Doe,</strong><br>本週重點。</p>', marks: null, notes: false, s2t: false })
  assert.ok(html.includes('Dear Alex Doe,'), html)
})

// verifier review-epub.md 第八節：正文開頭長得像稱呼，不可以刪
const NOT_GREETINGS = [
  '<p>Hi 大家好，今天想跟大家聊聊這週的三個觀察：</p>',
  '<p>Hi 各位，今天市場突然大跌，</p>',
  '<p>親愛的讀者，今天我們來看三個數字：</p>',
  '<p>親愛的，我把小孩縮小了，劇情如下：</p>',
  '<p>Dear reader, here are 3 numbers:</p>',
  "<p>Hello everyone, let's look at this:</p>",
  '<p>Hi 大家好，今天先看第一張圖：<br>這張圖顯示了趨勢。</p>',
  '<h1>書信史</h1><blockquote>Dear John,</blockquote>',
  '<h1>寫作範例</h1><pre>Dear Sir,</pre>',
  '<blockquote><p>Dear John,</p></blockquote><p>正文。</p>',
]

test('review B5: openings that only look like greetings stay in the guest copy and the preview', () => {
  for (const html of NOT_GREETINGS) {
    const a = guestArticle(html, { code, domains: [], convert: null })
    assert.equal(htmlMarkIndex(a.html).T, htmlMarkIndex(html).T, `${html} → ${a.html}`)
    const first = htmlMarkIndex(html.replace(/<h1>.*?<\/h1>/, '')).T.slice(0, 4)
    // 預覽描述也不刪（跟文章標題不同的標題本來就會留在描述裡）
    assert.ok(indexWords(describe(html, { title: 'x', domains: [], convert: null })).includes(first), html)
  }
})

test('review N8: a whole-paragraph greeting leaves no empty paragraph, marks still 0 offset', () => {
  const html = '<p>Dear Alex Doe,</p><p>本週重點要劃線。</p>'
  const a = guestArticle(html, { code, domains: [], convert: null })
  assert.ok(!/<p>\s*<\/p>/.test(a.html), a.html)
  const marks = guestMarks([stored({ ...pos(html, '重點要劃線'), quote: '重點要劃線' })], a, { marks: true, notes: false, convert: null })
  assert.equal(client(a.html, false).slice(marks[0].start, marks[0].end), indexWords('重點要劃線'))
})
