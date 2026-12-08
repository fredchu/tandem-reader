import { XMLParser } from 'fast-xml-parser'
import { Converter } from 'opencc-js'
import type { Dbs } from './db.ts'
import { readEntry, sanitizeDoc } from './epub.ts'
import { readMd, renderMd } from './md.ts'
import { indexTree, indexWords } from '../shared/mark-index.ts'

const parser = new XMLParser({ preserveOrder: true, ignoreAttributes: false, attributeNamePrefix: '', transformAttributeName: (name: string) => name.toLowerCase(), trimValues: false, parseTagValue: false, htmlEntities: true, allowBooleanAttributes: true, unpairedTags: ['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr'] })
const s2t = Converter({ from: 'cn', to: 'twp' })
const entitySupport = new Map<string, boolean>()
type Node = { tag: string; attrs: Record<string, string>; children: Node[]; text: string }

export function htmlMarkIndex(html: string, convert?: (s: string) => string) {
  // XML 解析器不認得所有 HTML 具名實體；整章寧可列為找不到原位，也不能把實體名稱當字數畫錯位置。
  for (const ref of new Set(html.match(/&[a-z][a-z0-9]*;?/gi) ?? [])) {
    if (!entitySupport.has(ref)) entitySupport.set(ref, parser.parse(`<p>${ref}</p>`)[0]?.p?.[0]?.['#text'] !== ref)
    if (!entitySupport.get(ref)) throw new Error(`unsupported HTML entity: ${ref}`)
  }
  const nodes = (parts: any[]): Node[] => parts.flatMap((p) => {
    const tag = Object.keys(p).find((k) => k !== ':@') ?? ''
    if (tag.startsWith('?') || tag.startsWith('!')) return []
    return [{ tag: tag.toLowerCase(), attrs: p[':@'] ?? {}, children: Array.isArray(p[tag]) ? nodes(p[tag]) : [], text: tag === '#text' ? String(p[tag]) : '' }]
  })
  const root: Node = { tag: '', attrs: {}, children: nodes(parser.parse(`<tandem-root>${html}</tandem-root>`)), text: '' }
  return indexTree(root, { children: (n) => n.children, tag: (n) => n.tag, attr: (n, k) => n.attrs[k] ?? null, text: (n) => convert ? convert(n.text) : n.text })
}

type Version = { id: string; kind: string; path: string; title: string; meta: string }
export type StoredMark = { id: string; user: string; item: string; ch: number; start: number; end: number; quote: string; note: string | null; color: string; created: number; updated: number; deleted: number }

// 不複製畫線：各版本都用原始 id 編輯／刪除，避免下一次換版又把已刪除的舊列接回來。
export async function projectedMarks(db: Dbs, user: string, opts: { item?: string; limit?: number; images?: string | null } = {}) {
  const versions = new Map((db.catalog.prepare('select id, kind, path, title, meta from versions').all() as Version[]).map((v) => [v.id, v]))
  const successors = new Map((db.user.prepare('select old, new from successors').all() as { old: string; new: string }[]).map((r) => [r.old, r.new]))
  const target = (id: string) => {
    const seen = new Set<string>()
    while (successors.has(id)) {
      if (seen.has(id)) return null
      seen.add(id)
      id = successors.get(id)!
    }
    return versions.has(id) ? id : null
  }
  const texts = new Map<string, Promise<string[][]>>()
  const chapterIndices = (v: Version) => {
    if (!texts.has(v.id)) texts.set(v.id, (async () => {
      const m = JSON.parse(v.meta)
      const htmls = v.kind === 'md' ? [renderMd(readMd(v.path).body, opts.images ?? null)] : v.kind === 'epub' ? await Promise.all(m.chapters.map(async (ch: any) => {
        const buf = await readEntry(v.path, ch.href)
        if (!buf) throw new Error(`missing chapter: ${ch.href}`)
        return sanitizeDoc(buf.toString('utf8'), ch.href, (p) => `/api/file/${v.id}/${p.split('/').map(encodeURIComponent).join('/')}`, (h) => {
          const i = m.chapters.findIndex((c: any) => c.href === h)
          return i < 0 ? null : i
        }).html
      })) : []
      return htmls.map((html: string) => {
        try {
          const raw = htmlMarkIndex(html).T
          const converted = htmlMarkIndex(html, s2t).T
          return converted.length === raw.length ? [raw, converted] : [raw]
        } catch { return [] }
      })
    })().catch(() => []))
    return texts.get(v.id)!
  }
  const rows = db.user.prepare('select * from marks where user = ? and deleted = 0 order by updated desc, id').all(user) as StoredMark[]
  const result = []
  for (const r of rows) {
    const item = target(r.item)
    if (opts.item && item !== opts.item) continue
    const v = item ? versions.get(item) : undefined
    let ch = r.ch, start = r.start, end = r.end
    let unresolved = !v
    if (v && r.item !== item) {
      const chapters = await chapterIndices(v)
      const q = indexWords(r.quote)
      const at = (n: number, k: number) => q && chapters[n]?.some((t) => k >= 0 && t.slice(k, k + q.length) === q)
      // 引文最多存 2000 字，原範圍可能更長；只在原位核對成功時保留完整範圍。
      if (!(at(ch, start) && end > start && end <= (chapters[ch]?.[0].length ?? 0) && (q.length === end - start || r.quote.length === 2000))) {
        const find = (n: number) => {
          const hits = new Set<number>()
          if (q) for (const t of chapters[n] ?? []) {
            let k = t.indexOf(q)
            while (k >= 0) { hits.add(k); k = t.indexOf(q, k + 1) }
          }
          return [...hits].map((start) => ({ ch: n, start }))
        }
        let hits = find(ch)
        if (!hits.length) hits = chapters.flatMap((_, n) => find(n))
        start = -1
        if (hits.length === 1) { ch = hits[0].ch; start = hits[0].start }
        if (start < 0 || r.quote.length === 2000) unresolved = true
        else end = start + q.length
      }
    }
    result.push({ ...r, item, ch: unresolved ? -1 : ch, start: unresolved ? -1 : start, end: unresolved ? -1 : end, unresolved, title: v?.title ?? '書檔已不在書庫', origin: { item: r.item, ch: r.ch, start: r.start, end: r.end } })
    if (opts.limit && result.length >= opts.limit) break
  }
  return opts.item ? result.sort((a, b) => a.ch - b.ch || a.start - b.start) : result
}
