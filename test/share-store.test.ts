import test, { type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openDbs } from '../server/db.ts'
import { loadConfig } from '../server/config.ts'
import { deleteShare, latestItem, listShares, putShare, shareByCode, ShareError, shareFor } from '../server/share.ts'

const options = { marks: true, notes: false, s2t: false }

function setup(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'share-store-'))
  const db = openDbs(dir)
  t.after(() => {
    db.catalog.close()
    db.user.close()
    rmSync(dir, { recursive: true })
  })
  db.catalog.exec(`insert into versions(id, kind, path, title) values
    ('md1','md','article.md','初版'), ('ep1','epub','book.epub','書')`)
  return db
}

test('updates options without changing the code; only the owner can revoke it', t => {
  const db = setup(t)
  const first = putShare(db, 'me', 'md1', options)
  const { code } = first
  assert.match(code, /^[A-Za-z0-9_-]{22}$/)
  assert.deepEqual(shareByCode(db, code), first)
  assert.equal(shareByCode(db, 'short'), null)
  assert.equal(putShare(db, 'me', 'md1', { ...options, notes: true }).code, code)
  assert.equal(shareFor(db, 'me', 'md1')?.notes, true)
  assert.equal(shareFor(db, 'other', 'md1'), null)
  assert.equal(deleteShare(db, 'other', code), false)
  assert.equal(deleteShare(db, 'me', code), true)
  assert.equal(shareByCode(db, code), null)
  assert.notEqual(putShare(db, 'me', 'md1', options).code, code)
})

test('conditional updates require the current share for this owner and item', t => {
  const db = setup(t)
  const owner = putShare(db, 'me', 'md1', options)
  const other = putShare(db, 'other', 'md1', options)
  const update = (item: string, code: string) => putShare(db, 'me', item, { ...options, notes: true, code })
  const gone = (e: unknown) => e instanceof ShareError && e.code === 'gone'
  assert.throws(() => update('ep1', owner.code), gone)
  assert.throws(() => update('missing', owner.code), gone)
  assert.throws(() => update('md1', other.code), gone)
  assert.deepEqual(shareByCode(db, other.code), other)
  assert.deepEqual(shareByCode(db, owner.code), owner)
  assert.equal(shareFor(db, 'me', 'ep1'), null)
  assert.deepEqual(update('md1', owner.code), { ...owner, notes: true })
  deleteShare(db, 'me', owner.code)
  assert.throws(() => update('md1', owner.code), gone)
  assert.equal(shareFor(db, 'me', 'md1'), null)
  const reopened = putShare(db, 'me', 'md1', options)
  assert.throws(() => update('md1', owner.code), gone)
  assert.deepEqual(shareFor(db, 'me', 'md1'), reopened)
})

test('rejects non-articles and missing versions', t => {
  const db = setup(t)
  for (const [id, code] of [['missing', 'not-found']]) {
    assert.throws(() => putShare(db, 'me', id, options), e => e instanceof ShareError && e.code === code)
  }
})

test('follows successors without duplicating shares and retains missing articles', t => {
  const db = setup(t)
  const first = putShare(db, 'me', 'md1', options)
  db.catalog.exec(`insert into versions(id, kind, path, title) values ('md2','md','article.md','新版');
    delete from versions where id = 'md1'`)
  db.user.exec("insert into successors values ('md1','md2')")
  assert.deepEqual(shareFor(db, 'me', 'md2'), first)
  assert.equal(putShare(db, 'me', 'md2', { ...options, code: first.code, notes: true }).code, first.code)
  assert.equal(shareFor(db, 'me', 'md1')?.notes, true)
  const updated = putShare(db, 'me', 'md2', { ...options, marks: false, s2t: true })
  assert.equal(updated.code, first.code)
  assert.deepEqual(listShares(db, 'me'), [{ ...first, marks: false, s2t: true, latest: 'md2', title: '新版' }])
  db.catalog.exec("delete from versions where id = 'md2'")
  assert.deepEqual(listShares(db, 'me'), [{ ...updated, latest: null, title: null }])
  assert.equal(shareFor(db, 'me', 'missing'), null)
  db.user.exec("insert into successors values ('md2','md1')")
  assert.equal(latestItem(db, 'md1'), null)
})

test('shareByCode rejects malformed codes even when they are stored', t => {
  const db = setup(t)
  const bad = ['short', 'a/' + 'b'.repeat(20), 'A'.repeat(21) + '.', 'A'.repeat(23), 'A'.repeat(22) + '\n']
  const insert = db.user.prepare('insert into shares(code, user, item, marks, notes, s2t, created) values (?, ?, ?, 1, 1, 0, 1)')
  for (const code of bad) insert.run(code, 'me', 'md1')
  for (const code of bad) assert.equal(shareByCode(db, code), null, JSON.stringify(code))
})

test('loadConfig ignores non-string publicBase and share domains', t => {
  const dir = mkdtempSync(join(tmpdir(), 'share-config-'))
  const env = { data: process.env.TANDEM_DATA, config: process.env.TANDEM_CONFIG }
  t.after(() => {
    for (const [k, v] of [['TANDEM_DATA', env.data], ['TANDEM_CONFIG', env.config]] as const) {
      if (v === undefined) delete process.env[k]
      else process.env[k] = v
    }
    rmSync(dir, { recursive: true })
  })
  process.env.TANDEM_DATA = dir
  process.env.TANDEM_CONFIG = join(dir, 'tandem.yaml')
  writeFileSync(process.env.TANDEM_CONFIG, 'publicBase: 123\nshareStripDomains: [5, " news.example.com ", "", null]\n')
  const bad = loadConfig()
  assert.equal(bad.publicBase, null)
  assert.deepEqual(bad.shareStripDomains, ['news.example.com'])
  writeFileSync(process.env.TANDEM_CONFIG, 'publicBase: " https://read.example.com// "\nshareStripDomains: news.example.com\n')
  const good = loadConfig()
  assert.equal(good.publicBase, 'https://read.example.com')
  assert.deepEqual(good.shareStripDomains, [])
})
