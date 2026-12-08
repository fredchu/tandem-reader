import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Converter } from 'opencc-js'
import { openDbs } from '../server/db.ts'
import { projectedMarks, htmlMarkIndex } from '../server/marks.ts'
import { sanitizeDoc } from '../server/epub.ts'
import { marksBook } from './fixtures/marks-book.ts'
import { indexWords } from '../shared/mark-index.ts'

const convert = Converter({ from: 'cn', to: 'twp' })
function fixture(t: any) {
  const dir = mkdtempSync(join(tmpdir(), 'marks-round2-'))
  const db = openDbs(dir)
  t.after(() => { db.catalog.close(); db.user.close(); rmSync(dir, { recursive: true, force: true }) })
  function version(id: string, chapters: string[], kind = 'epub', simplified = false) {
    const path = join(dir, id + '.epub')
    writeFileSync(path, marksBook(chapters))
    db.catalog.prepare('insert into versions(id,kind,path,title,meta) values(?,?,?,?,?)').run(id, kind, path, id, JSON.stringify({ simplified, chapters: chapters.map((_, i) => ({ href: `OPS/c${i}.xhtml` })) }))
    return path
  }
  function mark(id: string, item: string, quote: string, start = 0, ch = 0) {
    db.user.prepare('insert into marks(id,user,item,ch,start,end,quote,color,created,updated) values(?,?,?,?,?,?,?,?,?,?)').run(id, 'u', item, ch, start, start + indexWords(quote).length, quote, 'line', 1, 1)
  }
  function successor(old: string, next: string) { db.user.prepare('insert or replace into successors values(?,?)').run(old, next) }
  return { db, version, mark, successor }
}

test('R2 #1: only the requested rendered s2t coordinates, including unequal and cancelling lengths; global per-book settings', async (t) => {
  const f = fixture(t)
  for (const [i, html] of ['<p>优化后的算法支持Apple产品。</p>', '<p>优化测试Alpha方便面</p>'].entries()) {
    const id = `s2t-${i}`, old = `old-${i}`, quote = i ? 'Alpha' : 'Apple'
    f.version(id, [html], 'epub', true); f.successor(old, id)
    const start = htmlMarkIndex(html, convert).T.indexOf(quote.toLowerCase())
    f.mark(id, old, quote, start)
    const [m] = await projectedMarks(f.db, 'u', { item: id, s2t: true })
    assert.equal(m.start, start); assert.equal(m.unresolved, false)
    const [raw] = await projectedMarks(f.db, 'u', { item: id, s2t: false })
    assert.equal(raw.unresolved, true, 'short quotes must not relocate between coordinate systems')
  }
  let all = await projectedMarks(f.db, 'u')
  assert.ok(all.every((m) => !m.unresolved), 'global defaults to each book simplified metadata')
  f.db.user.prepare('insert into settings values(?,?,?)').run('u', 's2t-0', '{"s2t":false}')
  all = await projectedMarks(f.db, 'u')
  assert.equal(all.find((m) => m.id === 's2t-0')!.unresolved, true)
})

test('R2 #2: live A stops A-B-A cycle and shows both old and newly created marks', async (t) => {
  const f = fixture(t); f.version('A', ['<p>Original quote. New quote.</p>'])
  f.successor('A', 'B'); f.successor('B', 'A')
  f.mark('old', 'A', 'Original quote.'); f.mark('new', 'A', 'New quote.', 13)
  assert.equal((await projectedMarks(f.db, 'u', { item: 'A' })).length, 2)
})

test('R2 #4 #11: attribute ampersands, comments and styles do not trigger entity failures; unsafe sanitized HTML is rejected', () => {
  assert.equal(htmlMarkIndex('<img src="https://cdn/a?w=800&fmt=webp"><!-- &unknown; --><style>/* a < b */ &unknown;</style><p>Hello world & plain</p>').T, 'helloworldplain')
  assert.equal(htmlMarkIndex('<p>Hello &amp; world</p>').T, 'helloworld')
  assert.throws(() => htmlMarkIndex('<p>Hello &unknown;</p>'))
  for (const input of ['<p>1 < 2 and 3 > 1</p>', '<p><![CDATA[Hello CDATA]]></p>', '<p><a epub:type="noteref"/>Hello world</p>']) {
    const html = sanitizeDoc(input, 'ch0.xhtml', (p) => p, () => null).html
    console.log('sanitizeDoc retained:', html)
    assert.throws(() => htmlMarkIndex(html), html)
  }
})

test('R2 #5: short quotes verify in place but do not relocate; thresholds use indexWords length', async (t) => {
  const f = fixture(t)
  f.version('short', ['<p>Prefix Alpha abcdef</p>', '<p>台積電 abcdefghijkl</p>']); f.successor('old', 'short')
  f.mark('same', 'old', 'Alpha', 6)
  f.mark('short-moved', 'old', 'Alpha', 0)
  f.mark('six', 'old', 'a b c d e f', 0)
  f.mark('cross-short', 'old', '台積電', 0)
  f.mark('cross-long', 'old', 'abcdefghijkl', 0)
  const list = await projectedMarks(f.db, 'u', { item: 'short' })
  const m = (id: string) => list.find((r) => r.id === id)!
  assert.equal(m('same').unresolved, false)
  assert.equal(m('short-moved').unresolved, true)
  assert.equal(m('six').start, 11)
  assert.equal(m('cross-short').unresolved, true)
  assert.equal(m('cross-long').ch, 1)
})

test('R2 #7: audio and lowAlign successors stay listed unresolved; original marks are unchanged', async (t) => {
  const f = fixture(t)
  f.version('audio', [], 'audio'); f.successor('old-audio', 'audio'); f.mark('a', 'old-audio', 'Long enough quotation')
  f.version('low', ['<p>Long enough quotation</p>']); f.successor('old-low', 'low'); f.mark('l', 'old-low', 'Long enough quotation')
  f.db.user.prepare('insert into pairs values(?,?)').run('audio', 'low')
  f.db.catalog.prepare('insert into cuemap values(?,?,?,?)').run('audio', 'low', '[]', 0.2)
  f.mark('original', 'low', 'Long enough quotation')
  const list = await projectedMarks(f.db, 'u')
  assert.equal(list.find((m) => m.id === 'l')!.unresolved, true)
  assert.equal(list.find((m) => m.id === 'a')!.unresolved, true)
  assert.equal(list.find((m) => m.id === 'original')!.unresolved, false)
})

test('R2 #9 #11: a missing or malformed chapter does not invalidate a healthy chapter', async (t) => {
  const f = fixture(t)
  f.version('partial', ['<p>Healthy quotation. Broken quotation. Missing quotation.</p>', '<p><![CDATA[Broken quotation]]></p>'])
  const meta = f.db.catalog.prepare('select meta from versions where id=?').get('partial') as any
  const m = JSON.parse(meta.meta); m.chapters.push({ href: 'missing.xhtml' })
  f.db.catalog.prepare('update versions set meta=? where id=?').run(JSON.stringify(m), 'partial')
  f.successor('old', 'partial'); f.mark('healthy', 'old', 'Healthy quotation'); f.mark('broken', 'old', 'Broken quotation', 0, 1); f.mark('missing', 'old', 'Missing quotation', 0, 2)
  const list = await projectedMarks(f.db, 'u', { item: 'partial' })
  assert.equal(list.find((m) => m.id === 'healthy')!.unresolved, false)
  assert.ok(list.filter((m) => m.id !== 'healthy').every((m) => m.unresolved))
})

test('R2 #3 #12: 300-chapter cold/warm and 13-book global performance, bounded lazy indexing', async (t) => {
  const f = fixture(t)
  const html = '<p>' + '這是一段測試大書章節索引的文字內容。'.repeat(1000) + '</p>'
  for (let i = 0; i < 13; i++) {
    const id = `perf-${i}`; f.version(id, Array(300).fill(html)); f.successor(`old-${i}`, id); f.mark(id, `old-${i}`, '這是一段測試大書章節索引的文字內容', 0, 150)
  }
  const measure = async (fn: () => Promise<unknown>) => { const start = performance.now(); await fn(); return performance.now() - start }
  const cold = await measure(() => projectedMarks(f.db, 'u', { item: 'perf-0', s2t: false }))
  const warm = await measure(() => projectedMarks(f.db, 'u', { item: 'perf-0', s2t: false }))
  const global = await measure(() => projectedMarks(f.db, 'u', { limit: 20 }))
  console.log(`R2 projection performance: 300 chapters cold=${cold.toFixed(2)}ms warm=${warm.toFixed(2)}ms; 13 books global cold=${global.toFixed(2)}ms`)
  assert.ok(warm < 50, `warm=${warm}`); assert.ok(global < 2000, `global=${global}`)
})
