import { randomBytes } from 'node:crypto'
import type { Dbs } from './db.ts'

export type Share = {
  code: string; user: string; item: string
  marks: boolean; notes: boolean; s2t: boolean; created: number
}

export class ShareError extends Error {
  code: 'not-found' | 'not-text' | 'gone'
  constructor(code: ShareError['code']) {
    super(code)
    this.code = code
  }
}

export function latestItem(db: Dbs, id: string): string | null {
  const version = db.catalog.prepare('select 1 from versions where id = ?')
  const seen = new Set<string>()
  while (!version.get(id)) {
    if (seen.has(id)) return null
    seen.add(id)
    const next = db.user.prepare('select new from successors where old = ?').get(id) as { new: string | null } | undefined
    if (!next?.new) return null
    id = next.new
  }
  return id
}

type ShareRow = Omit<Share, 'marks' | 'notes' | 's2t'> & { marks: number; notes: number; s2t: number }

function fromRow(row: ShareRow): Share {
  return { ...row, marks: !!row.marks, notes: !!row.notes, s2t: !!row.s2t }
}

function userShares(db: Dbs, user: string): Share[] {
  const rows = db.user.prepare('select * from shares where user = ? order by created desc, rowid desc').all(user) as ShareRow[]
  return rows.map(fromRow)
}

export function shareFor(db: Dbs, user: string, item: string): Share | null {
  const latest = latestItem(db, item)
  if (!latest) return null
  return userShares(db, user).find(s => latestItem(db, s.item) === latest) ?? null
}

export function putShare(db: Dbs, user: string, item: string, o: { marks: boolean; notes: boolean; s2t: boolean; code?: string }): Share {
  return db.user.transaction(() => {
    const latest = latestItem(db, item)
    if (!latest) throw new ShareError(o.code === undefined ? 'not-found' : 'gone')
    const version = db.catalog.prepare('select kind from versions where id = ?').get(latest) as { kind: string } | undefined
    if (!version) throw new ShareError(o.code === undefined ? 'not-found' : 'gone')
    // 有文字的才能分享（文章、電子書）；純音檔沒有字可給
    if (version.kind !== 'md' && version.kind !== 'epub') throw new ShareError(o.code === undefined ? 'not-text' : 'gone')

    const existing = shareFor(db, user, latest)
    // 帶代號只更新這一筆，停止或重新分享後的舊請求不能開新分享。
    if (o.code !== undefined && existing?.code !== o.code) throw new ShareError('gone')
    const { marks, notes, s2t } = o
    if (existing) {
      db.user.prepare('update shares set marks = ?, notes = ?, s2t = ? where code = ?')
        .run(+marks, +notes, +s2t, existing.code)
      return { ...existing, marks, notes, s2t }
    }
    const code = randomBytes(16).toString('base64url')
    const created = Date.now()
    db.user.prepare('insert into shares(code, user, item, marks, notes, s2t, created) values (?, ?, ?, ?, ?, ?, ?)')
      .run(code, user, item, +marks, +notes, +s2t, created)
    return { code, user, item, marks, notes, s2t, created }
  }).immediate()
}

export function deleteShare(db: Dbs, user: string, code: string): boolean {
  return db.user.prepare('delete from shares where user = ? and code = ?').run(user, code).changes > 0
}

export function listShares(db: Dbs, user: string): (Share & { latest: string | null; title: string | null })[] {
  const title = db.catalog.prepare('select title from versions where id = ?').pluck()
  return userShares(db, user).map(s => {
    const latest = latestItem(db, s.item)
    return { ...s, latest, title: latest ? (title.get(latest) as string | null | undefined) ?? null : null }
  })
}

export function shareByCode(db: Dbs, code: string): Share | null {
  if (!/^[A-Za-z0-9_-]{22}$/.test(code)) return null
  const row = db.user.prepare('select * from shares where code = ?').get(code) as ShareRow | undefined
  return row ? fromRow(row) : null
}
