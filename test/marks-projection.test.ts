import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openDbs } from '../server/db.ts'
import { projectedMarks } from '../server/marks.ts'

function fixture(t: any, text: string) {
  const dir = mkdtempSync(join(tmpdir(), 'tandem-mark-projection-'))
  const db = openDbs(dir), file = join(dir, 'article.md')
  writeFileSync(file, text)
  db.catalog.prepare('insert into versions (id, kind, path, title, meta) values (?, ?, ?, ?, ?)').run('C', 'md', file, 'Article', '{}')
  db.user.prepare('insert into successors values (?, ?)').run('A', 'B')
  db.user.prepare('insert into successors values (?, ?)').run('B', 'C')
  const add = (id: string, quote: string, start: number, end: number, user = 'me') => db.user.prepare('insert into marks (id, user, item, ch, start, end, quote, note, color, created, updated) values (?, ?, ?, 0, ?, ?, ?, ?, ?, 1, 1)').run(id, user, 'A', start, end, quote, '保留備註', 'line')
  t.after(() => { db.catalog.close(); db.user.close(); rmSync(dir, { recursive: true, force: true }) })
  return { db, add }
}

test('Markdown projection shares rendered offsets, retains ambiguous and missing quotes, and isolates users', async (t) => {
  const { db, add } = fixture(t, '# Added heading\n\nShifted **quotation**.\n\nRepeated text. Repeated text.\n\n最后一段文字内容。')
  add('shift', 'Shifted quotation.', 0, 16)
  add('ambiguous', 'Repeated text.', 0, 12)
  add('missing', 'Removed paragraph.', 0, 16)
  // 第二輪只用書本實際座標系；短引文不能靠另一套索引重定位。
  db.catalog.prepare('update versions set meta = ? where id = ?').run('{"simplified":true}', 'C')
  add('traditional', '最後一段文字內容。', 0, 8)
  add('traditional-short', '最後一段', 0, 4)
  add('private', 'Shifted quotation.', 0, 16, 'someone-else')
  const rows = await projectedMarks(db, 'me', { item: 'C' })
  assert.equal(rows.length, 5)
  const shifted = rows.find((r) => r.id === 'shift')!
  assert.deepEqual([shifted.ch, shifted.start, shifted.end], [0, 'addedheading'.length, 'addedheadingshiftedquotation'.length])
  assert.equal(rows.find((r) => r.id === 'traditional')!.unresolved, false)
  for (const id of ['ambiguous', 'missing', 'traditional-short']) {
    const row = rows.find((r) => r.id === id)!
    assert.equal(row.ch, -1)
    assert.equal(row.unresolved, true)
    assert.equal(row.note, '保留備註')
  }
})

test('unsupported HTML entity before a quote is unresolved rather than painted at XML-parser offsets', async (t) => {
  const { db, add } = fixture(t, '<p>Caf&eacute; prefix. Target quotation.</p>')
  add('entity', 'Target quotation.', 10, 25)
  const [row] = await projectedMarks(db, 'me', { item: 'C' })
  assert.equal(row.unresolved, true)
  assert.deepEqual([row.ch, row.start, row.end], [-1, -1, -1])
  assert.equal(row.quote, 'Target quotation.')
  assert.equal(row.note, '保留備註')
  assert.deepEqual(row.origin, { item: 'A', ch: 0, start: 10, end: 25 })
})

test('successor cycle and missing catalog never loop or point global marks at an absent version', async (t) => {
  const { db, add } = fixture(t, 'Text')
  add('mark', 'Text', 0, 4)
  db.user.prepare('insert into successors values (?, ?)').run('C', 'A')
  let rows = await projectedMarks(db, 'me')
  assert.equal(rows.length, 1)
  // 活版本優先於過期的 successor；只有找不到任何活版本才列為遺失。
  assert.equal(rows[0].item, 'C')
  assert.equal(rows[0].unresolved, false)
  assert.equal(rows[0].quote, 'Text')
  db.user.prepare('delete from successors where old = ?').run('C')
  db.catalog.prepare('delete from versions').run()
  rows = await projectedMarks(db, 'me')
  assert.equal(rows[0].item, null)
  assert.equal(rows[0].note, '保留備註')
})
