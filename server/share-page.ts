import { Converter } from 'opencc-js'
import { parseHtmlTree, type Node } from './marks.ts'
import { indexTree } from '../shared/mark-index.ts'

// 個人連結：網址或連結文字命中就拿掉連結、留文字（電子報的退訂、管理訂閱這類）
export const PERSONAL_LINK: RegExp[] = [/unsubscribe/i, /manage/i, /preferences/i, /view in browser/i, /退訂/, /取消訂閱/]

const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr'])
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
const attrOf = (tag: string, name: string) => tag.match(new RegExp(`\\s${name}\\s*=\\s*"([^"]*)"`, 'i'))?.[1] ?? null
const decode = (s: string) => s.replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&')
const s2t = Converter({ from: 'cn', to: 'twp' })

function hostOf(href: string) {
  try { return new URL(href).hostname.toLowerCase() } catch { return null }
}

export function stripPersonalLinks(html: string, domains: string[]): string {
  const ds = domains.map((d) => d.trim().toLowerCase()).filter(Boolean)
  return html.replace(/<a\b([^>]*)>([\s\S]*?)<\/a\s*>/gi, (whole, attrs: string, inner: string) => {
    const href = decode(attrOf(' ' + attrs, 'href') ?? '')
    const text = decode(inner.replace(/<[^>]*>/g, ''))
    const host = hostOf(href)
    const personal = PERSONAL_LINK.some((re) => re.test(href) || re.test(text)) || (host !== null && ds.some((d) => host === d || host.endsWith('.' + d)))
    return personal ? inner : whole
  })
}

const LOCAL_IMG = /^\/api\/img\/([^"/?#]+)$/

export function shareImages(html: string): Set<string> {
  const out = new Set<string>()
  for (const m of html.matchAll(/<img\b[^>]*>/gi)) {
    const name = (attrOf(m[0], 'src') ?? '').match(LOCAL_IMG)?.[1]
    if (!name) continue
    try { out.add(decodeURIComponent(name)) } catch { /* 壞掉的編碼不算本篇圖片 */ }
  }
  return out
}

// 本機圖改走分享路徑；外部圖不載入，換成「查看原圖」連結。
// 連結帶 data-ui：文字索引會跳過它，加了這四個字劃線位置也不會偏
function rewriteImages(html: string, code: string) {
  return html.replace(/<img\b[^>]*>/gi, (tag) => {
    const src = decode(attrOf(tag, 'src') ?? '')
    if (LOCAL_IMG.test(src)) return tag.replace(/(\ssrc\s*=\s*")\/api\/img\//i, `$1/s/${code}/img/`)
    if (/^https?:\/\//i.test(src)) return `<a data-ui="" href="${esc(src)}" target="_blank" rel="noreferrer noopener">查看原圖</a>`
    return ''
  })
}

type Mark = { start: number; end: number; note: string | null }
type Point = { o: number; off: number }
const before = (a: Point, b: Point) => a.o < b.o || (a.o === b.o && a.off <= b.off)

function serialize(html: string, marks: Mark[], notes: boolean, convert: ((s: string) => string) | null) {
  const root = parseHtmlTree(html)
  const text = (n: Node) => convert ? convert(n.text) : n.text
  const { T, nodes, ni, off } = indexTree(root, { children: (n) => n.children, tag: (n) => n.tag, attr: (n, k) => n.attrs[k] ?? null, text })
  // 每個文字節點依文件順序編號，劃線的起訖點換成（第幾個文字節點, 節點內位置）
  const order = new Map<Node, number>()
  const walk = (n: Node) => { if (n.tag === '#text') order.set(n, order.size); else n.children.forEach(walk) }
  walk(root)
  const ranges = marks
    .filter((m) => Number.isInteger(m.start) && Number.isInteger(m.end) && m.start >= 0 && m.start < m.end && m.end <= T.length)
    .map((m) => ({
      from: { o: order.get(nodes[ni[m.start]])!, off: off[m.start] },
      to: { o: order.get(nodes[ni[m.end - 1]])!, off: off[m.end - 1] + 1 },
      note: notes && m.note ? m.note : null,
    }))
    .sort((a, b) => a.from.o - b.from.o || a.from.off - b.from.off)
  const out: string[] = []
  const textNode = (n: Node) => {
    const s = text(n), o = order.get(n)!
    const cuts = new Set([0, s.length])
    for (const r of ranges) {
      if (r.from.o === o) cuts.add(r.from.off)
      if (r.to.o === o) cuts.add(r.to.off)
    }
    const at = [...cuts].sort((a, b) => a - b)
    let open = false
    for (let i = 0; i < at.length - 1; i++) {
      const a = at[i], b = at[i + 1]
      const covered = ranges.some((r) => before(r.from, { o, off: a }) && before({ o, off: b }, r.to))
      if (covered && !open) { out.push('<mark>'); open = true }
      if (!covered && open) { out.push('</mark>'); open = false }
      out.push(esc(s.slice(a, b)))
      const ending = ranges.filter((r) => r.to.o === o && r.to.off === b)
      if (open && ending.length) { out.push('</mark>'); open = false }
      for (const r of ending) if (r.note) out.push(`<span class="note">備註：${esc(r.note)}</span>`)
    }
    if (open) out.push('</mark>')
  }
  const node = (n: Node) => {
    if (n.tag === '#text') return textNode(n)
    const attrs = Object.entries(n.attrs).map(([k, v]) => v === (true as unknown) ? ` ${k}` : ` ${k}="${esc(String(v))}"`).join('')
    out.push(`<${n.tag}${attrs}>`)
    if (VOID.has(n.tag)) return
    n.children.forEach(node)
    out.push(`</${n.tag}>`)
  }
  // 最外層是解析時包的 <tandem-root>，不輸出
  for (const c of root.children) c.children.forEach(node)
  return out.join('')
}

const STYLE = `
:root{color-scheme:light dark;--card:#fff;--ink:#1a1a1a;--ink-2:#4d4d4d;--ink-3:#6e6e6e;--rule:#e6e0db;--blue:#1d5fa8;--mark:rgba(242,183,5,.42);--tape:#2a1c15}
@media (prefers-color-scheme:dark){:root{--card:#1d1612;--ink:#e8ded6;--ink-2:#c9bcb2;--ink-3:#a8998d;--rule:#3a2a21;--blue:#6aa2e6;--tape:#120c09}img{filter:brightness(.85)}}
*{box-sizing:border-box}
html{background:var(--tape)}
body{margin:0 auto;max-width:44rem;min-height:100vh;padding:2.5rem 1.5rem 3rem;background:var(--card);color:var(--ink);font:17px/1.85 "PingFang TC","Noto Sans TC","Microsoft JhengHei",-apple-system,system-ui,sans-serif;-webkit-text-size-adjust:100%;overflow-wrap:anywhere}
header{border-bottom:1px solid var(--rule);margin-bottom:1.5rem;padding-bottom:1rem}
header h1{font-size:1.6rem;line-height:1.4;margin:0}
header p{color:var(--ink-3);margin:.4rem 0 0;font-size:.92rem}
article img{max-width:100%;height:auto}
article a{color:var(--blue)}
article blockquote{margin:1em 0;padding-left:1em;border-left:3px solid var(--rule);color:var(--ink-2)}
article pre{overflow-x:auto}
article table{border-collapse:collapse;display:block;overflow-x:auto}
article td,article th{border:1px solid var(--rule);padding:.3em .6em}
mark{background:var(--mark);color:inherit}
.note{color:var(--blue);border-bottom:2px solid var(--blue);font-size:.88em;margin-left:.3em}
footer{border-top:1px solid var(--rule);margin-top:2.5rem;padding-top:1rem;color:var(--ink-3);font-size:.8rem;text-align:center}
@media (max-width:600px){body{padding:1.5rem 1.1rem 2rem;font-size:16px}header h1{font-size:1.35rem}}
`

const doc = (title: string, body: string) => `<!doctype html>
<html lang="zh-Hant"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow, noarchive">
<meta name="referrer" content="no-referrer">
<title>${esc(title)}</title>
<style>${STYLE}</style>
</head><body>
${body}
</body></html>`

export function sharePage(o: { code: string; title: string; author: string | null; html: string; marks: Mark[] | null; notes: boolean; s2t: boolean }): string {
  const convert = o.s2t ? s2t : null
  const prepared = rewriteImages(o.html, o.code)
  let content: string
  try {
    content = serialize(prepared, o.marks ?? [], o.marks !== null && o.notes, convert)
  } catch {
    // 解析不了的文章（索引本來就算不出劃線位置）：照原樣送出，不疊劃線
    content = prepared
  }
  const title = convert ? convert(o.title) : o.title
  const author = o.author ? (convert ? convert(o.author) : o.author) : ''
  return doc(title, `<header><h1>${esc(title)}</h1>${author ? `<p>${esc(author)}</p>` : ''}</header>
<article>${content}</article>
<footer>由並讀分享</footer>`)
}

export function notFoundPage(): string {
  return doc('並讀', '<p>這個分享已關閉或不存在</p>')
}
