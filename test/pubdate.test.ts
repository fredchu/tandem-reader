import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { createServer } from 'node:net'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve, basename } from 'node:path'
import { parsePubDate, pickPubDate, pubOf, pubLabel, pubText } from '../shared/text.ts'
import { openDbs } from '../server/db.ts'
import type { Config, Source } from '../server/config.ts'
import { runScan } from '../server/scan.ts'
import { forget, prepareForScan } from '../server/epub.ts'
import { zipFixture } from './fixtures/zip.ts'

process.env.TANDEM_SMB_CACHE_SETTLE_MS = '100'
const NOW = Date.parse('2026-12-18T12:00:00+08:00')

test('parsePubDate 保留精度、換台北日期、丟假日期', () => {
  const p = (raw: unknown) => parsePubDate(raw, NOW)
  assert.deepEqual(p('2020-11-22'), { date: '2020-11-22', prec: 'day' })
  assert.deepEqual(p('2024-06'), { date: '2024-06', prec: 'month' })
  assert.deepEqual(p('2010'), { date: '2010', prec: 'year' })
  assert.deepEqual(p(2010), { date: '2010', prec: 'year' })
  // 剪藏前置欄位沒帶時區＝台北時間，照字面
  assert.deepEqual(p('2020-11-22 23:30'), { date: '2020-11-22', prec: 'day' })
  // 帶時區的換成台北日期（UTC 16:00＝台北隔天 00:00）
  assert.deepEqual(p('2010-12-31T16:00:00+00:00'), { date: '2011-01-01', prec: 'day' })
  assert.deepEqual(p('2025-03-01T22:00:00Z'), { date: '2025-03-02', prec: 'day' })
  assert.deepEqual(p('2025-03-01T00:00:00+08:00'), { date: '2025-03-01', prec: 'day' })
  assert.deepEqual(p('2025-03-01T10:00:00.123-05:00'), { date: '2025-03-01', prec: 'day' })
  assert.equal(p('0101-01-01T00:00:00+00:00'), null)
  assert.equal(p('1399'), null)
  assert.equal(p('2027-01-01'), null)
  assert.equal(p('2027'), null)
  assert.deepEqual(p('2026-12-18'), { date: '2026-12-18', prec: 'day' })
  assert.equal(p('2026-12-19'), null)
  assert.equal(p('2020-13'), null)
  assert.equal(p('2021-02-30'), null)
  assert.equal(p('2020-00-15'), null)
  assert.equal(p('2020-01-00'), null)
  assert.equal(p('2020-00'), null)
  assert.equal(p('2020-00-00'), null)
  assert.deepEqual(p('2020-1-5'), { date: '2020-01-05', prec: 'day' })
  assert.equal(p(''), null)
  assert.equal(p(undefined), null)
  assert.equal(p('不明'), null)
  const d = (value: string, event = '') => ({ value, event })
  assert.deepEqual(pickPubDate([d('2020-02-02', 'publication'), d('1998-08-08', 'original-publication'), d('2021')], NOW), { date: '1998-08-08', prec: 'day' })
  assert.deepEqual(pickPubDate([d('2023', 'modification'), d('2001-07-15', 'publication')], NOW), { date: '2001-07-15', prec: 'day' })
  assert.deepEqual(pickPubDate([d('0101-01-01T00:00:00+00:00', 'original-publication'), d('2005', 'publication')], NOW), { date: '2005', prec: 'year' })
  assert.deepEqual(pickPubDate([d('0101-01-01'), d('2099'), d('2012-05-05')], NOW), { date: '2012-05-05', prec: 'day' })
  assert.equal(pickPubDate([], NOW), null)
  assert.equal(pubLabel({ date: '2015', prec: 'year' }), '2015 年')
  assert.equal(pubLabel({ date: '2020-11-22', prec: 'day' }), '2020-11-22')
  assert.equal(pubText({ date: '2015', prec: 'year' }), '出版 2015 年')
  assert.equal(pubText({ date: '2025-06-02', prec: 'day' }), '發表 2025-06-02')
  assert.equal(pubText({ date: '2024-06', prec: 'month' }), '發表 2024-06')
})

test('pubOf：書到年、有聲文章音檔優先、有聲書音檔不補', () => {
  const book = { published: '2015-03-02', publishedPrec: 'day' as const }
  const article = { kind: 'article', published: '2025-06-01', publishedPrec: 'day' as const }
  assert.deepEqual(pubOf('epub', book, null), { date: '2015', prec: 'year' })
  assert.deepEqual(pubOf('epub', book, { kind: 'book' }), { date: '2015', prec: 'year' })
  assert.equal(pubOf('epub', {}, { kind: 'book' }), null)
  assert.deepEqual(pubOf('epub', book, article), { date: '2025-06-01', prec: 'day' })
  // podcast 電子書的 dc:date 是產生時間：音檔沒日期就整個不顯示
  assert.equal(pubOf('epub', book, { kind: 'article' }), null)
  assert.deepEqual(pubOf('md', { published: '2020-11-22', publishedPrec: 'day' }, { kind: 'article' }), { date: '2020-11-22', prec: 'day' })
  assert.deepEqual(pubOf('md', { published: '2020-11-22', publishedPrec: 'day' }, null), { date: '2020-11-22', prec: 'day' })
  assert.deepEqual(pubOf('audio', article, article), { date: '2025-06-01', prec: 'day' })
  assert.equal(pubOf('audio', { kind: 'book' }, { kind: 'book' }), null)
  assert.equal(pubOf('md', {}, null), null)
  assert.deepEqual(pubOf('epub', book, null, true), { date: '2015-03-02', prec: 'day' })
})

const opf = (title: string, dates: string) =>
  `<package xmlns:opf="http://www.idpf.org/2007/opf"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>${title}</dc:title><dc:creator>作者</dc:creator><dc:language>zh</dc:language>${dates}</metadata><manifest><item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/><item id="ch" href="ch.xhtml" media-type="application/xhtml+xml"/></manifest><spine><itemref idref="ch"/></spine></package>`
const book = (title: string, dates: string) => zipFixture({
  mimetype: 'application/epub+zip',
  'META-INF/container.xml': '<container><rootfiles><rootfile full-path="OPS/book.opf"/></rootfiles></container>',
  'OPS/book.opf': opf(title, dates),
  'OPS/nav.xhtml': '<nav epub:type="toc"><a href="ch.xhtml">第一章</a></nav>',
  'OPS/ch.xhtml': `<html><body><p>${title} 內文。</p></body></html>`,
})
const dc = (v: string, event = '') => `<dc:date${event ? ` opf:event="${event}"` : ''}>${v}</dc:date>`
const VTT = 'WEBVTT\n\n00:00:01.000 --> 00:00:03.000\n這是一段測試字幕的內容\n'

const EPUBS: Record<string, string> = {
  day: dc('2015-03-02'),
  month: dc('2024-06'),
  year: dc('2010'),
  fake: dc('0101-01-01T00:00:00+00:00'),
  future: dc('2099-01-01'),
  multi: dc('2023-05-01', 'modification') + dc('2001-07-15', 'publication'),
  first: dc('2019-04-01') + dc('2022-01-01'),
  orig: dc('2020-02-02', 'publication') + dc('1998-08-08', 'original-publication') + dc('2021-01-01'),
  fakeFirst: dc('0101-01-01T00:00:00+00:00') + dc('2012-05-05'),
  fakePub: dc('0101-01-01T00:00:00+00:00', 'publication') + dc('2013-06-06'),
  none: '',
  podcast: dc('2026-12-01T10:00:00+00:00'),
  podcastNoDate: dc('2026-12-01T10:00:00+00:00'),
  audiobook: dc('2008-09-09'),
  audiobookNoDate: '',
}
const MDS: Record<string, string> = {
  pubAt: 'published_at: 2021-05-06 09:30\npublished: 2020-01-01\ncreated: 2026-01-01',
  pub: 'published: 2020-11-22',
  created: 'created: 2026-01-05',
}

function setup(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'tandem-pubdate-'))
  const dirs = { books: join(root, 'books'), articles: join(root, 'articles'), audio: join(root, 'audio'), data: join(root, 'data') }
  for (const d of Object.values(dirs)) mkdirSync(d)
  for (const [k, d] of Object.entries(EPUBS)) writeFileSync(join(dirs.books, `${k}.epub`), book(`書-${k}`, d))
  // 真實書庫有 22 本檔尾多 1 位元組（其中一本同時是 0101 假日期）
  writeFileSync(join(dirs.books, 'tailFake.epub'), Buffer.concat([book('書-tailFake', dc('0101-01-01T00:00:00+00:00')), Buffer.from([0])]))
  writeFileSync(join(dirs.books, 'tailDay.epub'), Buffer.concat([book('書-tailDay', dc('2016-10-10')), Buffer.from([0])]))
  for (const [k, fm] of Object.entries(MDS)) writeFileSync(join(dirs.articles, `${k}.md`), `---\ntitle: 文-${k}\n${fm}\n---\n內文 ${k}\n`)
  const audio = (name: string, side: Record<string, unknown>) => {
    writeFileSync(join(dirs.audio, `${name}.m4a`), `audio-${name}`)
    writeFileSync(join(dirs.audio, `${name}.vtt`), VTT + name)
    writeFileSync(join(dirs.audio, `${name}.json`), JSON.stringify(side))
  }
  audio('podcast', { title: '書-podcast', pubdate_iso: '2025-06-01T22:00:00Z', duration_sec: 600 })
  audio('podcastNoDate', { title: '書-podcastNoDate', duration_sec: 600 })
  audio('audiobook', { title: '書-audiobook', pubdate_iso: '2026-12-10T00:00:00+00:00', duration_sec: 5 * 3600 })
  audio('audiobookNoDate', { title: '書-audiobookNoDate', pubdate_iso: '2026-12-10T00:00:00+00:00', duration_sec: 5 * 3600 })
  audio('lone', { title: '單獨有聲文章', pubdate_iso: '2024-02-03T08:00:00+08:00', duration_sec: 600 })
  audio('loneBook', { title: '單獨有聲書', pubdate_iso: '2026-12-10T00:00:00+00:00', duration_sec: 5 * 3600 })
  const sources: Source[] = [{ type: 'epub', path: dirs.books }, { type: 'md', path: dirs.articles }, { type: 'audio', path: dirs.audio }]
  t.after(async () => {
    for (const k of [...Object.keys(EPUBS), 'tailFake', 'tailDay']) await forget(join(dirs.books, `${k}.epub`))
    await prepareForScan()
    rmSync(root, { recursive: true, force: true })
  })
  return { root, dirs, sources }
}

type Row = { id: string; path: string; title: string; added: number; meta: string }

test('掃描存入發表日期；舊版本列（tocV 2、音檔沒版號）會重讀，added 不變', async (t) => {
  const { dirs, sources } = setup(t)
  const db = openDbs(dirs.data)
  t.after(() => { db.catalog.close(); db.user.close() })
  const cfg = {
    dataDir: dirs.data, port: 0, host: '127.0.0.1', password: null, cfPort: null, accessTeam: null, accessAud: null, users: null,
    pairEditors: null, defaultUser: 'test', sources, images: null, publicBase: null, shareStripDomains: [], backupDir: null, scanHour: 3,
    hardcoverToken: null, sourceCovers: {},
  } as Config
  await runScan(cfg, db)
  // 用檔名當鍵：配對音檔跟電子書同標題
  const rows = () => new Map((db.catalog.prepare('select id, path, title, added, meta from versions').all() as Row[]).map((r) => [basename(r.path), r]))
  const pub = (title: string) => {
    const m = JSON.parse(rows().get(title)!.meta)
    return m.published ? `${m.published}/${m.publishedPrec}` : null
  }
  assert.equal(pub('day.epub'), '2015-03-02/day')
  assert.equal(pub('month.epub'), '2024-06/month')
  assert.equal(pub('year.epub'), '2010/year')
  assert.equal(pub('fake.epub'), null)
  assert.equal(pub('future.epub'), null)
  assert.equal(pub('multi.epub'), '2001-07-15/day')
  assert.equal(pub('first.epub'), '2019-04-01/day')
  assert.equal(pub('none.epub'), null)
  assert.equal(pub('orig.epub'), '1998-08-08/day')
  assert.equal(pub('fakeFirst.epub'), '2012-05-05/day')
  assert.equal(pub('fakePub.epub'), '2013-06-06/day')
  assert.equal(pub('tailFake.epub'), null)
  assert.equal(pub('tailDay.epub'), '2016-10-10/day')
  assert.equal(pub('pubAt.md'), '2021-05-06/day')
  assert.equal(pub('pub.md'), '2020-11-22/day')
  assert.equal(pub('created.md'), null)
  // EPUB 自己的 dc:date 照存（顯示時才由配對音檔蓋過）
  assert.equal(pub('podcast.epub'), '2026-12-01/day')
  assert.equal(pub('lone.m4a'), '2024-02-03/day')
  assert.equal(pub('loneBook.m4a'), null)

  // added 跟改版前的算法一樣：epub 用檔案時間、md 仍含 created、音檔用 pubdate_iso
  const r = rows()
  assert.equal(r.get('day.epub')!.added, Math.floor(statSync(join(dirs.books, 'day.epub')).mtimeMs))
  assert.equal(r.get('created.md')!.added, Date.parse('2026-01-05T00:00:00+08:00'))
  assert.equal(r.get('pubAt.md')!.added, Date.parse('2021-05-06T09:30:00+08:00'))
  assert.equal(r.get('loneBook.m4a')!.added, Date.parse('2026-12-10T00:00:00+00:00'))
  assert.equal(r.get('podcastNoDate.epub')!.added, Math.floor(statSync(join(dirs.books, 'podcastNoDate.epub')).mtimeMs))

  // 模擬上一版的資料：拿掉日期、epub/md 版號 2、音檔沒版號
  const before = new Map([...r].map(([k, v]) => [k, v.added]))
  const upd = db.catalog.prepare('update versions set meta = ? where id = ?')
  for (const v of r.values()) {
    const m = JSON.parse(v.meta)
    delete m.published
    delete m.publishedPrec
    if (m.vtt) delete m.tocV
    else m.tocV = 2
    upd.run(JSON.stringify(m), v.id)
  }
  assert.equal(pub('day.epub'), null)
  await runScan(cfg, db)
  assert.equal(pub('day.epub'), '2015-03-02/day')
  assert.equal(pub('pub.md'), '2020-11-22/day')
  assert.equal(pub('lone.m4a'), '2024-02-03/day')
  for (const v of rows().values()) assert.equal(JSON.parse(v.meta).tocV, 3, v.title)
  assert.deepEqual(new Map([...rows()].map(([k, v]) => [k, v.added])), before)
})

async function freePort() {
  const server = createServer()
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok))
  const address = server.address()
  assert.ok(address && typeof address !== 'string')
  await new Promise<void>((ok) => server.close(() => ok()))
  return address.port
}

test('書櫃、單本、訪客單本都帶同一個日期', async (t) => {
  const { root, dirs, sources } = setup(t)
  const config = join(root, 'tandem.yaml')
  writeFileSync(config, `users:\n  a@example.com: me\npublicBase: https://read.example.com/\nsources:\n${sources.map((s) => `  - { type: ${s.type}, path: ${s.path} }`).join('\n')}\n`)
  const url = `http://127.0.0.1:${await freePort()}`
  const child = spawn(process.execPath, ['--experimental-strip-types', 'server/main.ts'], {
    env: { PATH: process.env.PATH, HOME: root, TANDEM_DATA: dirs.data, TANDEM_CONFIG: config, TANDEM_DIST: resolve('dist'), HOST: '127.0.0.1', PORT: new URL(url).port, TANDEM_SMB_CACHE_SETTLE_MS: '100' },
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
  })
  const LOGIN = { 'Tailscale-User-Login': 'a@example.com', 'Content-Type': 'application/json' }
  const api = async (path: string, method = 'GET', body?: unknown): Promise<any> => {
    const r = await fetch(url + path, { method, headers: LOGIN, body: body === undefined ? undefined : JSON.stringify(body) })
    assert.equal(r.status, 200, `${path}: ${await r.clone().text()}`)
    return r.json()
  }
  let items: any[] = []
  const until = Date.now() + 30_000
  while (Date.now() < until) {
    if (child.exitCode !== null) assert.fail(output)
    try {
      const st = await api('/api/status')
      if (st.count && !st.scan.running && st.scan.lastFinished) { items = (await api('/api/library')).items; break }
    } catch { /* 還在啟動 */ }
    await new Promise((ok) => setTimeout(ok, 100))
  }
  assert.ok(items.length, output)
  const by = (title: string) => items.find((i) => i.title === title)
  const show = (it: any) => it?.published ? pubLabel(it.published) : null
  assert.equal(show(by('書-day')), '2015 年')
  assert.equal(show(by('書-month')), '2024 年')
  assert.equal(show(by('書-fake')), null)
  assert.equal(show(by('書-none')), null)
  assert.equal(show(by('書-orig')), '1998 年')
  assert.equal(show(by('書-tailFake')), null)
  assert.equal(show(by('書-tailDay')), '2016 年')
  assert.equal(by('書-podcast').audio?.id ? show(by('書-podcast')) : 'unpaired', '2025-06-02')
  assert.equal(show(by('書-podcastNoDate')), null)
  assert.ok(by('書-audiobook').audio)
  assert.equal(show(by('書-audiobook')), '2008 年')
  assert.equal(show(by('書-audiobookNoDate')), null)
  assert.equal(show(by('文-pub')), '2020-11-22')
  assert.equal(show(by('文-created')), null)
  assert.equal(show(by('單獨有聲文章')), '2024-02-03')
  assert.equal(show(by('單獨有聲書')), null)

  // 排序用完整日期：書不截到年
  assert.equal(by('書-day').pubSort, '2015-03-02')
  assert.equal(by('書-podcast').pubSort, '2025-06-02')
  assert.equal(by('書-none').pubSort, null)
  assert.equal(by('書-audiobookNoDate').pubSort, null)
  // 沒發表日的文章（剪藏的推文）照加入日排，畫面上不冒充發表日
  assert.equal(by('文-created').pubSort, '2026-01-05')
  assert.equal(by('文-created').published, null)
  const podcast = by('書-podcast')
  assert.deepEqual((await api(`/api/item/${podcast.id}`)).published, { date: '2025-06-02', prec: 'day' })
  assert.deepEqual((await api(`/api/item/${by('書-day').id}`)).published, { date: '2015', prec: 'year' })
  assert.equal((await api(`/api/item/${by('文-created').id}`)).published, null)

  for (const [title, want] of [['書-podcast', { date: '2025-06-02', prec: 'day' }], ['書-day', { date: '2015', prec: 'year' }], ['文-pub', { date: '2020-11-22', prec: 'day' }]] as const) {
    const share = await api(`/api/share/${by(title).id}`, 'PUT', { marks: false, notes: false, s2t: false })
    const code = share.code ?? share.share?.code
    assert.ok(code, JSON.stringify(share))
    const r = await fetch(`${url}/s/${code}/item`)
    assert.equal(r.status, 200, title)
    assert.deepEqual((await r.json()).published, want, title)
  }
})
