import test, { type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openDbs } from '../server/db.ts'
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

test('rejects non-articles and missing versions', t => {
  const db = setup(t)
  for (const [id, code] of [['ep1', 'not-md'], ['missing', 'not-found']]) {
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
  const updated = putShare(db, 'me', 'md2', { ...options, marks: false, s2t: true })
  assert.equal(updated.code, first.code)
  assert.deepEqual(listShares(db, 'me'), [{ ...first, marks: false, s2t: true, latest: 'md2', title: '新版' }])
  db.catalog.exec("delete from versions where id = 'md2'")
  assert.deepEqual(listShares(db, 'me'), [{ ...updated, latest: null, title: null }])
  assert.equal(shareFor(db, 'me', 'missing'), null)
  db.user.exec("insert into successors values ('md2','md1')")
  assert.equal(latestItem(db, 'md1'), null)
})
