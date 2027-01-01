import Database from 'better-sqlite3'
import { createHash } from 'node:crypto'
import { join } from 'node:path'
import { setImmediate as yieldLoop } from 'node:timers/promises'
import type { Config } from './config.ts'
import type { Dbs } from './db.ts'
import { type Candidate, chapterSelect, conversion, searchParams, snippet, unpack } from './search.ts'

const signature = (fingerprint: string) => createHash('sha256').update(fingerprint).digest('hex').slice(0,16)
type Position = { id: string; sig: string; ch: number; a: number; b: number; score: number }
function valid(value: unknown): value is Position {
  if (!value || typeof value !== 'object') return false
  const { id, sig, ch, a, b, score } = value as Position
  return typeof id === 'string' && typeof sig === 'string' && Number.isSafeInteger(ch) && ch >= 0 &&
    Number.isSafeInteger(a) && Number.isSafeInteger(b) && a >= 0 && b > a && Number.isFinite(score)
}

// a、b 算的是碼點，先換成 UTF-16 位置。段落前後會重疊，開頭常是半句，跳到下一句再開始。
function passage(raw: string, { a, b, score }: Position) {
  let i = 0, offset = 0, start = -1, stop = -1
  for (const char of raw) {
    if (i === a) start = offset
    offset += char.length
    if (++i === b) { stop = offset; break }
  }
  if (start < 0 || stop < 0) return null
  if (start && !/[。！？!?\n]\s*$/.test(raw.slice(Math.max(0, start - 8), start))) {
    const half = /^[^。！？!?\n]{0,60}[。！？!?\n]/.exec(raw.slice(start, stop))
    if (half && raw.slice(start + half[0].length, stop).trim()) start += half[0].length
  }
  const text = raw.slice(start, stop), body = text.trimStart()
  if (!body) return null
  start += text.length - body.length
  return { start, end: start + [...body].slice(0, 90).join('').length, score }
}

export function meaningSearch(db: Dbs, dir: string, config: Config['meaning'], indexing: () => boolean) {
  const file = join(dir, 'search.db')
  const store = new Database(file, { readonly: true })
  const down = { hits: [], state: 'down' }
  let retryAt = 0
  function books() {
    const rows = store.prepare('select id,fingerprint from books').all() as { id: string; fingerprint: string }[]
    return { ready: !indexing(), books: rows.map(({ id, fingerprint }) => ({ id, sig: signature(fingerprint) })) }
  }
  async function raw(id: string) {
    // 逐章讀同一份快照。
    const reader = new Database(file, { readonly: true })
    try {
      reader.exec('begin')
      const fingerprint = reader.prepare('select fingerprint from books where id=?').pluck().get(id) as string | undefined
      if (!fingerprint) return null
      const chapters: [number,string][] = []
      const rows = reader.prepare('select ch,raw from chapters where id=? order by ch').iterate(id)
      for (const row of rows as Iterable<{ ch: number; raw: Buffer }>) {
        chapters.push([row.ch, (await unpack(row.raw)).toString()])
        await yieldLoop()
      }
      return { id, sig: signature(fingerprint), chapters }
    } finally { reader.close() }
  }
  async function query(user: string, params: Record<string,string>) {
    const parsed = searchParams(params, '10', 20)
    if (!parsed) return null
    if (!config) return { hits: [], state: 'unset' }
    if (Date.now() < retryAt) return down
    const { q, limit, s2t, where, args } = parsed
    const ids = where.length ? store.prepare(`select b.id from books b where ${where.join(' and ')}`).pluck().all(...args) : undefined
    if (ids && !ids.length) return { hits: [], state: 'ok' }
    let positions: unknown[]
    try {
      const response = await fetch(`${config.url}/find`, {
        method: 'POST', redirect: 'error', signal: AbortSignal.timeout(8000),
        headers: { Authorization: `Bearer ${config.token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ q, limit, ids }),
      })
      if (!response.ok) throw new Error()
      const body = await response.json()
      if (!Array.isArray(body?.hits)) throw new Error()
      positions = body.hits
    } catch {
      retryAt = Date.now() + 30000
      return down
    }
    const convert = conversion(db, user, s2t)
    const fingerprint = store.prepare('select fingerprint from books where id=?').pluck()
    const chapter = store.prepare(`${chapterSelect} where c.id=? and c.ch=?`)
    const hits = []
    for (const p of positions) {
      if (!valid(p) || (ids && !ids.includes(p.id))) continue
      const version = fingerprint.get(p.id) as string | undefined
      if (!version || signature(version) !== p.sig) continue
      const row = chapter.get(p.id, p.ch) as Candidate | undefined
      if (!row) continue
      const text = (await unpack(row.raw)).toString()
      const range = passage(text, p)
      if (!range) continue
      hits.push(snippet(row, text, range, convert(row), true).hit)
      if (hits.length === limit) break
    }
    return { hits, state: 'ok' }
  }
  return { books, raw, query }
}
