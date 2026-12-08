import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openDbs } from '../server/db.ts'
import { projectedMarks } from '../server/marks.ts'
import { marksBook } from './fixtures/marks-book.ts'

function fixture(t: any) {
  const dir = mkdtempSync(join(tmpdir(), 'marks-round3-'))
  const db = openDbs(dir)
  t.after(() => { db.catalog.close(); db.user.close(); rmSync(dir, { recursive: true, force: true }) })
  function version(id: string, chapters: string[], kind = 'epub') {
    const path = join(dir, id + '.epub')
    writeFileSync(path, marksBook(chapters))
    db.catalog.prepare('insert into versions(id,kind,path,title,meta) values(?,?,?,?,?)').run(id, kind, path, id, JSON.stringify({ chapters: chapters.map((_, i) => ({ href: `OPS/c${i}.xhtml` })) }))
  }
  function mark(id: string, quote: string) {
    db.user.prepare('insert into marks(id,user,item,ch,start,end,quote,color,created,updated) values(?,?,?,?,?,?,?,?,?,?)').run(id, 'u', 'old', 0, 0, quote.length, quote, 'line', 1, 1)
  }
  function successor(id: string) { db.user.prepare('insert into successors values(?,?)').run('old', id) }
  return { db, version, mark, successor }
}

test('R3 #2: 300 chapters with three deleted long quotes reuse bounded immutable projections under 50ms', async (t) => {
  const f = fixture(t)
  f.version('big-deleted', Array(300).fill('<p>' + '這是一段測試大書章節索引的文字內容。'.repeat(1000) + '</p>'))
  f.successor('big-deleted')
  for (let i = 0; i < 3; i++) f.mark(`deleted-${i}`, `原段已經刪除不會出現在任何章節的長引文${i}`)
  const timed = async () => { const start = performance.now(); const rows = await projectedMarks(f.db, 'u', { item: 'big-deleted', s2t: false }); return { ms: performance.now() - start, rows } }
  const first = await timed(), second = await timed()
  assert.equal(second.rows.length, 3)
  assert.ok(second.rows.every((m) => m.unresolved))
  assert.deepEqual(second.rows, first.rows)
  console.log(`R3 deleted quotes / 300 chapters / 3 marks: first=${first.ms.toFixed(2)}ms second=${second.ms.toFixed(2)}ms`)
  assert.ok(second.ms < 50, `second=${second.ms}`)
  // Mutable notes are never cached, and an edited source quote changes the cache key.
  const editedQuote = '這是一段測試大書章節索引的文字內容'
  f.db.user.prepare('update marks set note=?, quote=?, end=? where id=?').run('fresh note', editedQuote, editedQuote.length, 'deleted-0')
  const edited = (await projectedMarks(f.db, 'u', { item: 'big-deleted', s2t: false })).find((m) => m.id === 'deleted-0')!
  assert.equal(edited.note, 'fresh note')
  assert.equal(edited.unresolved, false)
})

test('R3 #2: truncated 2000-character quote never scans other chapters', async (t) => {
  const f = fixture(t)
  f.version('truncated', ['<p>No matching quote.</p>', '<p>' + '甲'.repeat(2000) + '</p>'])
  f.successor('truncated'); f.mark('truncated', '甲'.repeat(2000))
  // This also guards against opening a chapter ZIP entry at all, not just rejecting its result.
  const { default: yauzl } = await import('yauzl')
  const original = yauzl.ZipFile.prototype.openReadStream
  let reads = 0
  yauzl.ZipFile.prototype.openReadStream = function (...args: any[]) { reads++; return original.apply(this, args as any) }
  try {
    assert.equal((await projectedMarks(f.db, 'u', { item: 'truncated' }))[0].unresolved, true)
    assert.equal(reads, 1)
  } finally { yauzl.ZipFile.prototype.openReadStream = original }
})

test('R3 #2: malformed and missing chapters cache negative index results across distinct projections', async (t) => {
  const f = fixture(t)
  f.version('negative', ['<p><![CDATA[Ambiguous chapter]]></p>'])
  const meta = { chapters: [{ href: 'OPS/c0.xhtml' }, { href: 'missing.xhtml' }] }
  f.db.catalog.prepare('update versions set meta=? where id=?').run(JSON.stringify(meta), 'negative')
  f.successor('negative'); f.mark('negative', 'Long enough missing quotation')
  const { default: yauzl } = await import('yauzl')
  const original = yauzl.ZipFile.prototype.openReadStream
  let reads = 0
  yauzl.ZipFile.prototype.openReadStream = function (...args: any[]) { reads++; return original.apply(this, args as any) }
  try {
    for (const [i, ch] of [0, 0, 1, 1].entries()) {
      // A different source quote avoids the projection cache and exercises the chapter cache.
      f.db.user.prepare('update marks set ch=?, quote=? where id=?').run(ch, `Another long quotation ${i}`, 'negative')
      assert.equal((await projectedMarks(f.db, 'u', { item: 'negative' }))[0].unresolved, true)
    }
    assert.equal(reads, 1, 'malformed chapter is parsed once; the missing chapter has no stream')
  } finally { yauzl.ZipFile.prototype.openReadStream = original }
})

test('R3 #3 A: manual audio pairing wins over automatic pairing and blocks EPUB projection for lowAlign', async (t) => {
  const f = fixture(t)
  f.version('paired-A', ['<p>Long enough quotation</p>']); f.successor('paired-A'); f.mark('paired-A', 'Long enough quotation')
  f.version('auto-A', [], 'audio'); f.version('manual-A', [], 'audio')
  f.db.catalog.prepare('insert into autopairs values(?,?,?,?)').run('auto-A', 'paired-A', 'title', 1)
  f.db.catalog.prepare('insert into cuemap values(?,?,?,?)').run('auto-A', 'paired-A', '[]', 0.9)
  // Warm a valid projection before a pairing change: mutable lowAlign must still win.
  assert.equal((await projectedMarks(f.db, 'u', { item: 'paired-A' }))[0].unresolved, false)
  f.db.user.prepare('insert into pairs values(?,?)').run('manual-A', 'paired-A')
  f.db.catalog.prepare('insert into cuemap values(?,?,?,?)').run('manual-A', 'paired-A', '[]', 0.2)
  assert.equal((await projectedMarks(f.db, 'u', { item: 'paired-A' }))[0].unresolved, true)
})

test('R3 #3 B: missing paired audio ignores stale lowAlign cuemap and retains EPUB projection', async (t) => {
  const f = fixture(t)
  f.version('paired-B', ['<p>Long enough quotation</p>']); f.successor('paired-B'); f.mark('paired-B', 'Long enough quotation')
  f.db.user.prepare('insert into pairs values(?,?)').run('missing-B', 'paired-B')
  f.db.catalog.prepare('insert into cuemap values(?,?,?,?)').run('missing-B', 'paired-B', '[]', 0.2)
  const [m] = await projectedMarks(f.db, 'u', { item: 'paired-B' })
  assert.equal(m.unresolved, false); assert.equal(m.ch, 0); assert.equal(m.start, 0)
})
