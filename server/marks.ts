import { XMLParser, XMLValidator } from 'fast-xml-parser'
import { Converter } from 'opencc-js'
import { setImmediate } from 'node:timers/promises'
import type { Dbs } from './db.ts'
import { readEntry, sanitizeDoc } from './epub.ts'
import { readMd, renderMd } from './md.ts'
import { finalPairs } from './scan.ts'
import { indexTree, indexWords } from '../shared/mark-index.ts'

const voidTags = ['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr']
const parser = new XMLParser({ preserveOrder: true, ignoreAttributes: false, attributeNamePrefix: '', transformAttributeName: (name: string) => name.toLowerCase(), trimValues: false, parseTagValue: false, htmlEntities: true, allowBooleanAttributes: true, unpairedTags: voidTags })
const s2t = Converter({ from: 'cn', to: 'twp' })
const entitySupport = new Map<string, boolean>()
type Node = { tag: string; attrs: Record<string, string>; children: Node[]; text: string }

export function htmlMarkIndex(html: string, convert?: (s: string) => string) {
  html = html.replace(/<!--[\s\S]*?-->/g, '').replace(/<style\b[^>]*>[\s\S]*?<\/style\s*>/gi, '')
  // sanitizeDoc 保留 HTML 的歧義寫法；XML 與瀏覽器可能算出不同文字時不猜位置。
  if (/<!\[CDATA\[/i.test(html) || /<\s*(?!area\b|base\b|br\b|col\b|embed\b|hr\b|img\b|input\b|link\b|meta\b|param\b|source\b|track\b|wbr\b)[a-z][^>]*\/\s*>/i.test(html)) throw new Error('ambiguous HTML')
  const text = html.replace(/<[^>]*>/g, '')
  for (const ref of new Set(text.match(/&[a-z][a-z0-9]*;/gi) ?? [])) {
    if (!entitySupport.has(ref)) entitySupport.set(ref, parser.parse(`<p>${ref}</p>`)[0]?.p?.[0]?.['#text'] !== ref)
    if (!entitySupport.get(ref)) throw new Error(`unsupported HTML entity: ${ref}`)
  }
  const wrapped = `<tandem-root>${html}</tandem-root>`
  if (XMLValidator.validate(wrapped.replace(/&/g, '&amp;'), { allowBooleanAttributes: true, unpairedTags: voidTags }) !== true) throw new Error('malformed HTML')
  const nodes = (parts: any[]): Node[] => parts.flatMap((p) => {
    const tag = Object.keys(p).find((k) => k !== ':@') ?? ''
    if (tag.startsWith('?') || tag.startsWith('!')) return []
    return [{ tag: tag.toLowerCase(), attrs: p[':@'] ?? {}, children: Array.isArray(p[tag]) ? nodes(p[tag]) : [], text: tag === '#text' ? String(p[tag]) : '' }]
  })
  const root: Node = { tag: '', attrs: {}, children: nodes(parser.parse(wrapped)), text: '' }
  return indexTree(root, { children: (n) => n.children, tag: (n) => n.tag, attr: (n, k) => n.attrs[k] ?? null, text: (n) => convert ? convert(n.text) : n.text })
}

type Version = { id: string; kind: string; path: string; title: string; meta: string }
export type StoredMark = { id: string; user: string; item: string; ch: number; start: number; end: number; quote: string; note: string | null; color: string; created: number; updated: number; deleted: number }
// 指紋代表不可變內容；限制章數與總字數，避免全站查詢把整座書庫留在記憶體。
const indices = new Map<string, string | null>()
const indexNamespaces = new WeakMap<Dbs, number>()
let indexSize = 0, nextNamespace = 0
const INDEX_MAX = 1024, INDEX_CHARS = 8_000_000
function remember(key: string, text: string | null) {
  if ((text?.length ?? 0) > INDEX_CHARS) return
  indexSize -= indices.get(key)?.length ?? 0
  indices.delete(key)
  indices.set(key, text); indexSize += text?.length ?? 0
  while (indices.size > INDEX_MAX || indexSize > INDEX_CHARS) {
    const key = indices.keys().next().value!
    indexSize -= indices.get(key)?.length ?? 0; indices.delete(key)
  }
}

type Projection = Readonly<{ ch: number; start: number; end: number; unresolved: boolean }>
const projections = new WeakMap<Dbs, Map<string, Projection>>()
const PROJECTION_MAX = 2048

// 不複製畫線：各版本都用原始 id 編輯／刪除，避免下一次換版又把已刪除的舊列接回來。
export async function projectedMarks(db: Dbs, user: string, opts: { item?: string; limit?: number; images?: string | null; s2t?: boolean } = {}) {
  // Independent catalogs can reuse an id (notably test/import databases); never share failures.
  let namespace = indexNamespaces.get(db)
  if (namespace === undefined) { namespace = nextNamespace++; indexNamespaces.set(db, namespace) }
  let projected = projections.get(db)
  if (!projected) { projected = new Map(); projections.set(db, projected) }
  const audioOf = new Map<string, string>()
  for (const p of finalPairs(db)) audioOf.set(p.text, p.audio)
  const versions = new Map<string, Version | undefined>()
  const version = (id: string) => {
    if (!versions.has(id)) versions.set(id, db.catalog.prepare('select id, kind, path, title, meta from versions where id = ?').get(id) as Version | undefined)
    return versions.get(id)
  }
  const successors = new Map((db.user.prepare('select old, new from successors').all() as { old: string; new: string }[]).map((r) => [r.old, r.new]))
  const target = (id: string) => {
    const seen = new Set<string>()
    while (!version(id)) {
      if (seen.has(id) || !successors.has(id)) return null
      seen.add(id); id = successors.get(id)!
    }
    return id
  }
  let rows: StoredMark[]
  if (opts.item) {
    const predecessors = new Set([opts.item])
    let changed = true
    while (changed) {
      changed = false
      for (const [old, next] of successors) if (predecessors.has(next) && !predecessors.has(old)) { predecessors.add(old); changed = true }
    }
    const query = db.user.prepare('select * from marks where user = ? and item = ? and deleted = 0')
    rows = [...predecessors].flatMap((id) => query.all(user, id) as StoredMark[]).sort((a, b) => b.updated - a.updated || a.id.localeCompare(b.id))
  } else rows = db.user.prepare('select * from marks where user = ? and deleted = 0 order by updated desc, id').all(user) as StoredMark[]
  const books = new Map<string, { meta: any; convert: boolean; count: number; hrefs: Map<string, number>; blocked: boolean }>()
  const book = (v: Version) => {
    if (!books.has(v.id)) {
      const meta = JSON.parse(v.meta)
      const settings = db.user.prepare('select json from settings where user = ? and id = ?').get(user, v.id) as { json: string } | undefined
      const convert = opts.s2t ?? (settings ? JSON.parse(settings.json).s2t : undefined) ?? !!meta.simplified
      const aId = audioOf.get(v.id)
      const map = aId && version(aId) ? db.catalog.prepare('select rate from cuemap where audio = ? and text = ?').get(aId, v.id) as { rate: number } | undefined : undefined
      books.set(v.id, { meta, convert, count: v.kind === 'md' ? 1 : meta.chapters?.length ?? 0, hrefs: new Map((meta.chapters ?? []).map((c: any, i: number) => [c.href, i])), blocked: v.kind === 'audio' || (map != null && map.rate < 0.5) })
    }
    return books.get(v.id)!
  }
  const chapter = async (v: Version, n: number): Promise<string | null> => {
    const b = book(v)
    if (n < 0 || n >= b.count) return null
    const key = `${namespace}:${v.id}:${n}:${+b.convert}`
    if (indices.has(key)) {
      const text = indices.get(key) ?? null; indices.delete(key); indices.set(key, text); return text
    }
    await setImmediate()
    try {
      let html: string
      if (v.kind === 'md') html = renderMd(readMd(v.path).body, opts.images ?? null)
      else {
        const href = b.meta.chapters[n].href
        const buf = await readEntry(v.path, href)
        if (!buf) { remember(key, null); return null }
        html = sanitizeDoc(buf.toString('utf8'), href, (p) => `/api/file/${v.id}/${p.split('/').map(encodeURIComponent).join('/')}`, (h) => b.hrefs.get(h) ?? null).html
      }
      const text = htmlMarkIndex(html, b.convert ? s2t : undefined).T
      remember(key, text); return text
    } catch { remember(key, null); return null }
  }
  const result = []
  for (const r of rows) {
    const item = target(r.item)
    if (opts.item && item !== opts.item) continue
    const v = item ? version(item) : undefined
    let ch = r.ch, start = r.start, end = r.end
    let unresolved = !v
    if (v && r.item !== item) {
      const b = book(v), q = indexWords(r.quote)
      // Only immutable source coordinates, quote, target fingerprint and coordinate system.
      // Pairing can change independently: always check blocked before consulting the cache.
      const key = JSON.stringify([r.item, r.ch, r.start, r.end, r.quote, v.id, b.convert])
      const hit = !b.blocked ? projected.get(key) : undefined
      if (hit) {
        ({ ch, start, end, unresolved } = hit)
        projected.delete(key); projected.set(key, hit)
      } else {
        const text = b.blocked ? null : await chapter(v, ch)
        const at = text !== null && q && start >= 0 && text.slice(start, start + q.length) === q
        if (b.blocked || (text === null && ch >= 0 && ch < b.count)) unresolved = true
        else if (!(at && end > start && end <= (text?.length ?? 0) && (q.length === end - start || r.quote.length === 2000))) {
          const find = (text: string | null, n: number) => {
            const hits: { ch: number; start: number }[] = []
            if (text !== null && q) {
              let k = text.indexOf(q)
              while (k >= 0 && hits.length < 2) { hits.push({ ch: n, start: k }); k = text.indexOf(q, k + 1) }
            }
            return hits
          }
          let hits = !b.blocked && q.length >= 6 ? find(text, ch) : []
          if (!hits.length && !b.blocked && q.length >= 12 && r.quote.length !== 2000) {
            for (let n = 0; n < b.count && hits.length < 2; n++) if (n !== ch) {
              await setImmediate()
              hits.push(...find(await chapter(v, n), n))
            }
          }
          start = -1
          if (hits.length === 1 && r.quote.length !== 2000) { ch = hits[0].ch; start = hits[0].start }
          if (start < 0) unresolved = true
          else end = start + q.length
        }
        if (!b.blocked) {
          projected.set(key, Object.freeze({ ch, start, end, unresolved }))
          if (projected.size > PROJECTION_MAX) projected.delete(projected.keys().next().value!)
        }
      }
    }
    result.push({ ...r, item, ch: unresolved ? -1 : ch, start: unresolved ? -1 : start, end: unresolved ? -1 : end, unresolved, title: v?.title ?? '書檔已不在書庫', origin: { item: r.item, ch: r.ch, start: r.start, end: r.end } })
    if (opts.limit && result.length >= opts.limit) break
  }
  return opts.item ? result.sort((a, b) => a.ch - b.ch || a.start - b.start) : result
}
