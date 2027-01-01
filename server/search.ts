import Database from 'better-sqlite3'
import { Converter } from 'opencc-js'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { setImmediate as yieldLoop } from 'node:timers/promises'
import { promisify } from 'node:util'
import { deflate, inflate } from 'node:zlib'
import { indexWords } from '../shared/mark-index.ts'
import { parseVtt } from '../shared/text.ts'
import type { Dbs } from './db.ts'
import { docText, privateBook, sanitizeDoc } from './epub.ts'
import { parseHtmlTree, type Node } from './marks.ts'
import { readMd, renderMd } from './md.ts'
import { finalPairs, scanState } from './scan.ts'
import { s2t } from './share-page.ts'

const pack = promisify(deflate)
export const unpack = promisify(inflate)
const blocks = /^(address|article|aside|blockquote|br|caption|dd|div|dl|dt|fieldset|figcaption|figure|footer|form|h[1-6]|header|hr|li|main|nav|ol|p|pre|section|table|td|th|tr|ul)$/
const hasLink = (n: Node): boolean => n.children.some(c => c.tag === 'a' || hasLink(c))

export function chapterText(html: string) {
  let raw = ''
  function visit(n: Node) {
    const { tag, attrs } = n
    if (['script', 'style', 'template'].includes(tag) || attrs['data-ui'] != null) return
    if (tag === 'a' && (attrs.role === 'doc-noteref' || /noteref/.test(attrs['epub:type'] ?? ''))) return
    if (tag === 'sup' && hasLink(n)) return
    if (tag === '#text') { raw += n.text; return }
    const block = blocks.test(tag)
    if (block && raw && !raw.endsWith('\n')) raw += '\n'
    n.children.forEach(visit)
    if (block && raw && !raw.endsWith('\n')) raw += '\n'
  }
  try { visit(parseHtmlTree(html)); return { raw, exact: 1 } }
  catch { return { raw: docText(html), exact: 0 } }
}

const simplify = Converter({ from: 'tw', to: 'cn' })
const folded = new Map<string, string>()
function fold(text: string) {
  let out = ''
  for (const c of text) {
    let f = folded.get(c)
    if (f === undefined) {
      f = /\p{Script=Han}/u.test(c) ? simplify(c) : c.toLowerCase()
      if (f.length !== c.length) f = c
      folded.set(c, f)
    }
    out += f
  }
  return out
}
const east = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}ー]/u
const word = /[\p{L}\p{N}]/u
// 查詢不能要求長詞的首尾單字，因為它可能在更長的漢字段落中間。
function tokens(text: string, query = false) {
  const result = new Set<string>()
  let latin = '', first = '', last = '', pair = false, previous = ''
  function flush() {
    if (latin) result.add(latin)
    if (last && (!query || !pair)) { result.add(first); result.add(last) }
    latin = first = last = ''; pair = false
  }
  for (const c of text) {
    if (east.test(c)) {
      if (latin) flush()
      if (last) { result.add(last + c); pair = true }
      else {
        first = c
        // 核對時會略過標點，候選也要涵蓋跨標點的兩字詞。
        if (!query && previous) result.add(previous + c)
      }
      previous = c
      last = c
    } else if (word.test(c)) {
      if (last) flush()
      previous = ''
      latin += c
    } else flush()
  }
  flush()
  // 保留原單字，另收帶連接符的合寫形式（COVID-19 → covid19）。
  if (!query) {
    for (const m of text.matchAll(/(?<![a-z0-9])[a-z0-9]+(?:[-‐‑.'’/]+[a-z0-9]+)+/g)) result.add(indexWords(m[0]))
  }
  return [...result]
}

type Version = { id: string; kind: string; title: string; author: string; source: string; added: number; simplified: number; path: string }
type Book = Version & { hasAudio: number; fingerprint: string; transcript?: string }
function desired(db: Dbs) {
  const rows = db.catalog.prepare(`select id,kind,path,title,author,sourceLabel source,added,coalesce(json_extract(meta,'$.simplified'),0) simplified from versions`).all() as Version[]
  const ids = new Set(rows.map(v => v.id)), paired = new Set<string>(), audio = new Map<string, string>()
  for (const p of finalPairs(db)) if (ids.has(p.audio) && ids.has(p.text)) {
    paired.add(p.audio); audio.set(p.text, p.audio)
  }
  const rate = db.catalog.prepare('select rate from cuemap where audio=? and text=?').pluck()
  const books = new Map<string, Book>()
  for (const v of rows) {
    if (paired.has(v.id)) continue
    const a = audio.get(v.id)
    const transcript = v.kind === 'audio' ? v.id : a && Number(rate.get(a, v.id)) < 0.5 ? a : undefined
    const hasAudio = Number(!!a || !!transcript)
    // 版本 id 就是原檔（音檔則是 VTT）的指紋。
    const fingerprint = JSON.stringify([v.kind, transcript ?? v.id, hasAudio, v.source, v.title, v.author, v.added, v.simplified])
    books.set(v.id, { ...v, transcript, hasAudio, fingerprint })
  }
  return books
}

const format = 2
export function textSearch(db: Dbs, dir: string, images?: string | null) {
  const file = join(dir, 'search.db')
  const store = new Database(file)
  store.exec('pragma journal_mode=WAL; pragma cache_size=-2048; pragma temp_store=file')
  if (store.pragma('user_version', { simple: true }) !== format) store.exec(`
    begin; drop table if exists ft; drop table if exists chapters; drop table if exists books;
    create table books(id text primary key, fingerprint, kind, title, author, source, added, simplified, hasAudio, chapterCount);
    create table chapters(id text, ch integer, chapterTitle, raw blob, exact, times, unique(id,ch));
    create virtual table ft using fts5(words, tokenize='ascii', content='', contentless_delete=1, detail=column);
    pragma user_version=${format}; commit`)
  // 先逐章暫存到磁碟，避免在等 NAS、壓縮或讓出事件迴圈時持有寫入交易。
  store.exec('create temp table stage(ch integer primary key, title, raw, exact, times, words); pragma temp.cache_size=-1024')
  const stage = store.prepare('insert into stage values(?,?,?,?,?,?)')
  const remove = store.transaction((id: string) => {
    store.prepare('delete from ft where rowid in (select rowid from chapters where id=?)').run(id)
    store.prepare('delete from chapters where id=?').run(id)
    store.prepare('delete from books where id=?').run(id)
  })
  const publish = store.transaction((b: Book, count: number) => {
    remove(b.id)
    store.prepare('insert into books values(?,?,?,?,?,?,?,?,?,?)').run(b.id,b.fingerprint,b.transcript ? 'audio' : b.kind,b.title,b.author,b.source,b.added,b.simplified,b.hasAudio,count)
    store.prepare('insert into chapters select ?,ch,title,raw,exact,times from stage').run(b.id)
    store.prepare('insert into ft(rowid,words) select c.rowid,s.words from chapters c join stage s on s.ch=c.ch where c.id=?').run(b.id)
  })
  let generation = 0, active: Promise<void> | undefined
  async function build(b: Book, ticket: number) {
    const meta = JSON.parse(db.catalog.prepare('select meta from versions where id=?').pluck().get(b.transcript ?? b.id) as string)
    const chapters: { href: string; title: string }[] = b.transcript ? [] : meta.chapters ?? []
    const hrefs = new Map(chapters.map((c, i) => [c.href, i]))
    const count = chapters.length || 1
    const book = !b.transcript && b.kind === 'epub' ? await privateBook(b.path) : null
    try {
      for (let ch = 0; ch < count; ch++) {
        await yieldLoop()
        if (generation !== ticket) return
        let raw = '', exact = 1, times: number[] | null = null
        if (b.transcript) {
          times = []
          for (const cue of parseVtt(await readFile(meta.vtt, 'utf8'))) {
            times.push(raw.length, cue.start)
            raw += cue.text + '\n'
          }
        } else if (book) {
          const href = chapters[ch].href, data = await book.read(href)
          if (!data) throw new Error(`missing ${href}`)
          const html = sanitizeDoc(data.toString('utf8'), href, p => `/api/file/${b.id}/${p.split('/').map(encodeURIComponent).join('/')}`, h => hrefs.get(h) ?? null).html
          ;({ raw, exact } = chapterText(html))
        } else ({ raw, exact } = chapterText(renderMd(readMd(b.path).body, images ?? null)))
        stage.run(ch, chapters[ch]?.title ?? '', await pack(raw), exact, times && JSON.stringify(times), tokens(fold(raw)).join(' '))
      }
      if (generation === ticket) publish(b, count)
    } finally {
      await book?.close()
      store.exec('delete from stage')
    }
  }
  async function reconcile(ticket: number) {
    await yieldLoop()
    if (ticket !== generation) return
    const wanted = desired(db)
    for (const { id, fingerprint } of store.prepare('select id,fingerprint from books').all() as Book[]) {
      if (ticket !== generation) return
      if (!wanted.has(id)) { remove(id); await yieldLoop() }
      else if (wanted.get(id)!.fingerprint === fingerprint) wanted.delete(id)
    }
    for (const b of wanted.values()) {
      if (ticket !== generation) return
      try { await build(b, ticket) } catch (e) {
        // 內容或配對已經變了，舊的那份跳過去會對不上，先撤下，下次同步再建
        if (ticket === generation) remove(b.id)
        console.warn('search index', b.id, e)
      }
    }
  }
  function sync() {
    if (scanState.running || scanState.error) return
    const ticket = ++generation
    active = Promise.resolve(active).then(() => reconcile(ticket)).catch(e => console.error('search sync', e))
      .finally(() => { if (ticket === generation) active = undefined })
  }
  async function stop() {
    ++generation
    await active
    active = undefined
  }
  const indexing = () => !!active || scanState.running
  return { sync, stop, indexing, query: (user: string, params: Record<string,string>) => query(file, db, user, params, indexing) }
}

export type Candidate = { id: string; kind: string; title: string; author: string; source: string; hasAudio: number; ch: number; chapterTitle: string; chapterCount: number; simplified: number; added: number; exact: number; raw: Buffer; times: string | null }
const boundary = `(?!${east.source})${word.source}`
function term(text: string) {
  const letters = [...indexWords(text)]
  const left = east.test(letters[0]) ? '' : `(?<!${boundary})`
  const right = east.test(letters.at(-1)!) ? '' : `(?!${boundary})`
  const pattern = new RegExp(left + letters.join('[^\\p{L}\\p{N}]*') + right, 'gu')
  const expression = (s: string) => tokens(s, true).map(t => `"${t}"`).join(' AND ')
  const variants = new Set([expression(text), expression(letters.join(''))])
  return { pattern, match: `(${[...variants].join(' OR ')})` }
}
function verify(raw: string, terms: ReturnType<typeof term>[]) {
  const text = fold(raw)
  let start = Infinity, end = 0, score = 0
  for (const { pattern } of terms) {
    let found = false
    for (const m of text.matchAll(pattern)) {
      found = true; score++
      if (m.index < start) { start = m.index; end = start + m[0].length }
    }
    if (!found) return null
  }
  return { start, end, score }
}
export function snippet(row: Candidate, raw: string, match: NonNullable<ReturnType<typeof verify>>, convert: boolean, passage = false) {
  const { start, end, score } = match
  const { raw: compressed, times, exact, simplified, added, ...info } = row
  const display = (s: string) => convert ? s2t(s) : s
  let sec: number | null = null
  if (times) {
    const map: number[] = JSON.parse(times)
    for (let i = 0; i < map.length && map[i] <= start; i += 2) sec = map[i+1]
  }
  const hit = { ...info, hasAudio: !!info.hasAudio, off: exact ? indexWords(display(raw.slice(0,start))).length : null,
    frac: start / raw.length, sec, before: passage ? '' : display(raw.slice(Math.max(0,start-30),start)), match: passage ? '' : display(raw.slice(start,end)),
    after: passage ? display(raw.slice(start,end).replace(/\r\n?|\n/g,' ')) : display(raw.slice(end,end+30)) }
  return { score, added, hit }
}
export function searchParams(params: Record<string,string>, fallback: string, max: number) {
  const { q = '', limit = fallback, ids, source, audio, s2t = '1' } = params
  const list = ids?.split(',')
  if (!/^\d+$/.test(limit) || +limit < 1 || +limit > max || [...q].length > 100 || (list && (list.length > 300 || list.some(id => !id.trim()))) || !/^[01]$/.test(s2t) || (audio !== undefined && audio !== '1')) return null
  const where: string[] = [], args: string[] = []
  if (source !== undefined) { where.push('b.source=?'); args.push(source) }
  if (audio) where.push('b.hasAudio=1')
  if (list) { where.push('b.id in (select value from json_each(?))'); args.push(JSON.stringify(list)) }
  return { q, limit: +limit, s2t, where, args }
}
export function conversion(db: Dbs, user: string, s2t: string) {
  const setting = db.user.prepare("select json_extract(json,'$.s2t') from settings where user=? and id=?").pluck()
  return (row: Candidate) => Boolean(setting.get(user,row.id) ?? (s2t === '1' && row.simplified))
}
export const chapterSelect = 'select b.id,b.kind,b.title,b.author,b.source,b.hasAudio,b.chapterCount,b.simplified,b.added,c.* from chapters c join books b on b.id=c.id'
async function query(file: string, db: Dbs, user: string, params: Record<string,string>, indexing: () => boolean) {
  const parsed = searchParams(params, '30', 50)
  if (!parsed) return null
  const { q, limit, s2t, where, args } = parsed
  const words = fold(q.trim()).split(/\s+/)
  if (words.some(w => [...indexWords(w)].length < 2)) return { hits: [], tooShort: true }
  const terms = words.map(term)
  where.unshift('ft match ?'); args.unshift(terms.map(t => t.match).join(' AND '))
  const ranked: ReturnType<typeof snippet>[] = []
  const convert = conversion(db, user, s2t)
  // 獨立讀取快照：逐列解壓時不阻擋背景寫入，排序也不帶壓縮內文。
  const reader = new Database(file, { readonly: true })
  let n = 0, truncated = false
  try {
    reader.exec('pragma cache_size=-1024; pragma temp_store=file')
    const from = `from ft join chapters c on c.rowid=ft.rowid join books b on b.id=c.id where ${where.join(' and ')}`
    const candidates = reader.prepare(`select c.rowid rid ${from} order by bm25(ft) limit 300`)
    const get = reader.prepare(`${chapterSelect} where c.rowid=?`)
    for (const { rid } of candidates.iterate(...args) as Iterable<{ rid: number }>) {
      if (++n % 20 === 0) await yieldLoop()
      if (n === 300) truncated = !!reader.prepare(`select 1 ${from} limit 1 offset 300`).get(...args)
      const row = get.get(rid) as Candidate
      const raw = (await unpack(row.raw)).toString('utf8')
      const m = verify(raw, terms)
      if (m) ranked.push(snippet(row, raw, m, convert(row)))
    }
  } finally { reader.close() }
  ranked.sort((a,b) => b.score - a.score || b.added - a.added)
  const counts = new Map<string, number>(), hits = []
  for (const { hit } of ranked) {
    const count = counts.get(hit.id) ?? 0
    if (count >= 3) continue
    counts.set(hit.id, count+1); hits.push(hit)
    if (hits.length === +limit) break
  }
  return { hits, more: truncated || ranked.length > hits.length, indexing: indexing() }
}
