import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { mkdtempSync, mkdirSync, writeFileSync, statSync, utimesSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { syncBuiltinESMExports } from 'node:module'
import { openDbs } from '../server/db.ts'
import type { Config, Source } from '../server/config.ts'
import { runScan, scanState } from '../server/scan.ts'
import { readMeta, readEntry, forget, prepareForScan, listEntries } from '../server/epub.ts'
import yauzl from 'yauzl'

process.env.TANDEM_SMB_CACHE_SETTLE_MS = '100'

// 無壓縮 ZIP 讓測試能真正原地覆寫 EPUB，而不依賴外部 zip 指令或預先產生的書檔。
function epub(title: string, chapter: string) {
  const entries = {
    mimetype: 'application/epub+zip',
    'META-INF/container.xml': '<container><rootfiles><rootfile full-path="OPS/book.opf"/></rootfiles></container>',
    'OPS/book.opf': `<package><metadata><title>${title}</title><creator>Author</creator><language>en</language></metadata><manifest><item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/><item id="ch" href="chapter.xhtml" media-type="application/xhtml+xml"/></manifest><spine><itemref idref="ch"/></spine></package>`,
    'OPS/nav.xhtml': `<nav epub:type="toc"><a href="chapter.xhtml">${chapter}</a></nav>`,
    'OPS/chapter.xhtml': `<html><body><h1>${chapter}</h1><p>${title} chapter content.</p></body></html>`,
  }
  const locals: Buffer[] = []
  const directory: Buffer[] = []
  let offset = 0
  for (const [name, text] of Object.entries(entries)) {
    const filename = Buffer.from(name)
    const data = Buffer.from(text)
    let crc = 0xffffffff
    for (const byte of data) {
      crc ^= byte
      for (let i = 0; i < 8; i++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0)
    }
    crc = (crc ^ 0xffffffff) >>> 0
    const local = Buffer.alloc(30)
    local.writeUInt32LE(0x04034b50)
    local.writeUInt16LE(20, 4)
    local.writeUInt32LE(crc, 14)
    local.writeUInt32LE(data.length, 18)
    local.writeUInt32LE(data.length, 22)
    local.writeUInt16LE(filename.length, 26)
    locals.push(local, filename, data)
    const central = Buffer.alloc(46)
    central.writeUInt32LE(0x02014b50)
    central.writeUInt16LE(20, 4)
    central.writeUInt16LE(20, 6)
    central.writeUInt32LE(crc, 16)
    central.writeUInt32LE(data.length, 20)
    central.writeUInt32LE(data.length, 24)
    central.writeUInt16LE(filename.length, 28)
    central.writeUInt32LE(offset, 42)
    directory.push(central, filename)
    offset += local.length + filename.length + data.length
  }
  const central = Buffer.concat(directory)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50)
  end.writeUInt16LE(Object.keys(entries).length, 8)
  end.writeUInt16LE(Object.keys(entries).length, 10)
  end.writeUInt32LE(central.length, 12)
  end.writeUInt32LE(offset, 16)
  return Buffer.concat([...locals, central, end])
}

type Version = { id: string; title: string; meta: string }

function library(t: TestContext, type: 'epub' | 'md' = 'epub') {
  const root = mkdtempSync(join(tmpdir(), 'tandem-rescan-'))
  const books = join(root, 'books')
  mkdirSync(books)
  const db = openDbs(root)
  const source: Source = { type, path: books }
  const cfg: Config = {
    dataDir: root, port: 8890, host: '127.0.0.1', password: null, cfPort: null,
    accessTeam: null, accessAud: null, users: null,
    pairEditors: null, defaultUser: 'test', sources: [source],
    images: null, publicBase: null, shareStripDomains: [], backupDir: null, scanHour: 3, hardcoverToken: null, sourceCovers: {},
  }
  const file = join(books, `book.${type}`)
  t.after(async () => {
    await forget(file)
    await prepareForScan()
    db.catalog.close()
    db.user.close()
    rmSync(root, { recursive: true, force: true })
  })
  return {
    db, cfg, file,
    version: () => db.catalog.prepare('select id, title, meta from versions where path = ?').get(file) as Version,
    count: () => (db.catalog.prepare('select count(*) as n from versions').get() as { n: number }).n,
    successor: (id: string) => db.user.prepare('select new from successors where old = ?').get(id) as { new: string } | undefined,
  }
}

test('rescan replaces an in-place overwritten cached EPUB and links its successor', async (t) => {
  const l = library(t)
  writeFileSync(l.file, epub('Old book', 'Old chapter'))
  await runScan(l.cfg, l.db)
  const old = l.version()
  assert.equal(old.title, 'Old book')
  assert.equal((await readMeta(l.file)).title, 'Old book')
  assert.match((await readEntry(l.file, 'OPS/chapter.xhtml'))!.toString(), /Old chapter/)
  const before = statSync(l.file)
  writeFileSync(l.file, epub('Replacement book', 'Replacement chapter'))
  // 模擬 NAS 的 mtime 留在舊值；換檔辨識不能只看修改時間。
  utimesSync(l.file, before.atime, before.mtime)
  assert.equal(statSync(l.file).ino, before.ino)
  assert.notEqual(statSync(l.file).size, before.size)
  await runScan(l.cfg, l.db)
  const next = l.version()
  assert.notEqual(next.id, old.id)
  assert.equal(next.title, 'Replacement book')
  assert.equal(JSON.parse(next.meta).chapters[0].title, 'Replacement chapter')
  assert.deepEqual(l.successor(old.id), { new: next.id })
  assert.equal(l.db.catalog.prepare('select 1 from versions where id = ?').get(old.id), undefined)
  assert.equal((await readMeta(l.file)).title, 'Replacement book')
  assert.equal(scanState.error, null)
})

test('rescan preserves the old version after a corrupt EPUB and recovers on the next scan', async (t) => {
  const l = library(t)
  const good = epub('Healthy book', 'Healthy chapter')
  writeFileSync(l.file, good)
  await runScan(l.cfg, l.db)
  const old = l.version()
  await readMeta(l.file)
  writeFileSync(l.file, good.subarray(0, Math.floor(good.length / 2)))
  const warn = t.mock.method(console, 'warn')
  await assert.doesNotReject(runScan(l.cfg, l.db))
  assert.deepEqual(l.version(), old)
  assert.equal(l.count(), 1)
  assert.equal(l.successor(old.id), undefined)
  assert.ok(warn.mock.calls.some(({ arguments: args }) => args[0] === 'scan fail' && args[1] === l.file))
  assert.equal(scanState.error, null)
  assert.equal(scanState.running, false)
  writeFileSync(l.file, epub('Repaired replacement book', 'Repaired chapter'))
  await runScan(l.cfg, l.db)
  const next = l.version()
  assert.notEqual(next.id, old.id)
  assert.equal(next.title, 'Repaired replacement book')
  assert.deepEqual(l.successor(old.id), { new: next.id })
  assert.equal(l.count(), 1)
})

test('rescan replaces an in-place overwritten Markdown even with the old mtime', async (t) => {
  const l = library(t, 'md')
  writeFileSync(l.file, '# Old article\n\n## Old section\n\nOld text.\n')
  await runScan(l.cfg, l.db)
  const old = l.version()
  const before = statSync(l.file)
  writeFileSync(l.file, '# Replacement article\n\n## Replacement section\n\nNew longer text.\n')
  utimesSync(l.file, before.atime, before.mtime)
  await runScan(l.cfg, l.db)
  const next = l.version()
  assert.notEqual(next.id, old.id)
  assert.equal(next.title, 'Replacement article')
  assert.ok(JSON.parse(next.meta).subs.some((s: { title: string }) => s.title === 'Replacement section'))
  assert.deepEqual(l.successor(old.id), { new: next.id })
})

test('rescan does not rehash unchanged files, but does hash a changed file', async (t) => {
  const l = library(t)
  writeFileSync(l.file, epub('Unchanged book', 'Chapter'))
  await runScan(l.cfg, l.db)
  const old = l.version()
  await readMeta(l.file)
  const stream = t.mock.method(fs, 'createReadStream')
  syncBuiltinESMExports()
  t.after(() => { stream.mock.restore(); syncBuiltinESMExports() })
  await runScan(l.cfg, l.db)
  assert.deepEqual(l.version(), old)
  assert.equal(stream.mock.calls.filter(({ arguments: args }) => args[0] === l.file).length, 0)
  writeFileSync(l.file, epub('Changed and longer book', 'Changed chapter'))
  await runScan(l.cfg, l.db)
  assert.equal(stream.mock.calls.filter(({ arguments: args }) => args[0] === l.file).length, 1)
  assert.notEqual(l.version().id, old.id)
})

test('EPUB cache refresh holds new reads until every cached book can be reopened', async (t) => {
  const l = library(t)
  writeFileSync(l.file, epub('Before refresh', 'Old chapter'))
  await readMeta(l.file)
  writeFileSync(l.file, epub('After refresh with new content', 'New chapter'))
  const refreshing = prepareForScan()
  assert.equal(prepareForScan(), refreshing)
  let readFinished = false
  const reading = readMeta(l.file).then((meta) => { readFinished = true; return meta })
  await new Promise((resolve) => setTimeout(resolve, 50))
  assert.equal(readFinished, false)
  await refreshing
  assert.equal((await reading).title, 'After refresh with new content')
})

test('rescan does not close an unchanged EPUB opened by a reader during the scan', async (t) => {
  const l = library(t)
  writeFileSync(l.file, epub('Unchanged book', 'Chapter'))
  await runScan(l.cfg, l.db)
  let reading: ReturnType<typeof listEntries> | undefined
  let closes = 0
  const open = yauzl.open
  t.mock.method(yauzl, 'open', (path: string, options: yauzl.Options, cb: (err: Error | null, zip?: yauzl.ZipFile) => void) => {
    open(path, options, (err, zip) => {
      if (zip) {
        const close = zip.close.bind(zip)
        zip.close = () => { closes++; close() }
      }
      cb(err, zip)
    })
  })
  const stat = fs.statSync
  const statMock = t.mock.method(fs, 'statSync', (...args: Parameters<typeof fs.statSync>) => {
    if (args[0] === l.file && !reading) reading = listEntries(l.file)
    return stat(...args)
  })
  syncBuiltinESMExports()
  t.after(() => { statMock.mock.restore(); syncBuiltinESMExports() })
  await runScan(l.cfg, l.db)
  await reading
  await new Promise((resolve) => setImmediate(resolve))
  assert.ok(reading)
  assert.equal(closes, 0)
  assert.match((await readEntry(l.file, 'OPS/chapter.xhtml'))!.toString(), /Chapter/)
})

test('rescan retains unreadable audio and continues both content pairing and cue alignment', async (t) => {
  const l = library(t, 'md')
  writeFileSync(l.file, '# Matching article\n\nSome chapter content for audio alignment.\n')
  const audioDir = join(l.cfg.dataDir, 'audio')
  mkdirSync(audioDir)
  l.cfg.sources.push({ type: 'audio', path: audioDir, kind: 'book' })
  const paths = ['paired', 'unpaired', 'healthy'].map((name) => join(audioDir, name))
  for (const [i, path] of paths.entries()) {
    writeFileSync(path + '.mp3', 'audio')
    writeFileSync(path + '.json', JSON.stringify({ title: i === 1 ? 'Unmatched audio' : 'Matching article' }))
    writeFileSync(path + '.vtt', `WEBVTT\n\n00:00:00.000 --> 00:00:02.000\nSome chapter content for audio alignment ${i}.\n`)
  }
  await runScan(l.cfg, l.db)
  const old = l.db.catalog.prepare("select id from versions where kind = 'audio' order by id").all()
  assert.equal(old.length, 3)
  l.db.catalog.prepare('delete from cuemap').run()
  for (const path of paths.slice(0, 2)) writeFileSync(path + '.vtt', 'Changed but temporarily unreadable subtitle')
  const read = fs.readFileSync
  const reading = t.mock.method(fs, 'readFileSync', (...args: Parameters<typeof fs.readFileSync>) => {
    if (paths.slice(0, 2).some((path) => args[0] === path + '.vtt')) throw new Error('subtitle unavailable')
    return read(...args)
  })
  syncBuiltinESMExports()
  t.after(() => { reading.mock.restore(); syncBuiltinESMExports() })
  const warn = t.mock.method(console, 'warn')
  await runScan(l.cfg, l.db)
  assert.deepEqual(l.db.catalog.prepare("select id from versions where kind = 'audio' order by id").all(), old)
  assert.equal(scanState.error, null)
  assert.equal(scanState.running, false)
  assert.equal(warn.mock.calls.filter(({ arguments: args }) => args[0] === 'scan fail').length, 2)
  assert.equal(warn.mock.calls.filter(({ arguments: args }) => args[0] === 'audio cues unavailable').length, 2)
  assert.equal((l.db.catalog.prepare('select count(*) as n from cuemap').get() as { n: number }).n, 1)
})
