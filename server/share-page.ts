import { Converter } from 'opencc-js'
import { parseHtmlTree, type Node } from './marks.ts'
import { docText } from './epub.ts'
import { indexTree } from '../shared/mark-index.ts'

// 個人連結：網址或連結文字命中就拿掉連結、留文字（電子報的退訂、管理訂閱這類）。簡體也要認：拿掉連結在轉繁之前
const SEP = '[\\s_\\-\\u00a0]+'
export const PERSONAL_LINK: RegExp[] = [/unsubscribe/i, /manage/i, /preferences/i, new RegExp(`view${SEP}in${SEP}browser`, 'i'), /退訂/, /取消訂閱/, /退订/, /取消订阅/]

const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr'])
// 連內容一起丟：會跑程式、改樣式、送資料、載外部東西的標籤
const DROP = new Set(['script', 'style', 'iframe', 'frame', 'frameset', 'object', 'embed', 'applet', 'form', 'input', 'button', 'textarea', 'select', 'meta', 'base', 'link', 'template', 'noscript', 'svg', 'math', 'video', 'audio', 'source', 'track', 'picture'])
// 會載東西、跳去別處或改版面的屬性：一律不照抄（href 與 img 的 src 另外處理）
const DROP_ATTR = /^(on|xmlns)|^(src|srcset|href|xlink:href|action|formaction|poster|background|ping|lowsrc|dynsrc|data|style)$/i
const IMAGE_EXT = /\.(png|jpe?g|gif|webp|avif)$/i
const LOCAL_IMG = /^\/api\/img\/([^"/?#]+)$/
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
const s2t = Converter({ from: 'cn', to: 'twp' })
// 解析器已把實體還原；再去掉控制字元與空白：java\tscript: 也要認得出來
const urlOf = (v: unknown) => typeof v === 'string' ? v.replace(/[\u0000- \u007f-\u009f]/g, '') : ''
const textOf = (n: Node): string => n.tag === '#text' ? n.text : n.children.map(textOf).join('')

function personal(href: string, text: string, domains: string[]) {
  if (!/^https?:/i.test(href)) return true // 只留 http／https：javascript:、data:、mailto: 一律拿掉連結
  let host: string
  try { host = new URL(href).hostname.toLowerCase().replace(/\.$/, '') } catch { return true } // 解析不了：寧可多拿掉
  // 百分比編碼可以一層包一層，也可以夾壞碼讓整段解碼失敗：一次只解一個 %XX、壞的跳過，解到不再變為止，每一層都比對。
  // 還能正常解成 UTF-8 的那層也留一份，中文字樣（退訂）才比得到。解了 20 層還在變：當成個人的
  const forms = [href]
  for (let cur = href, i = 0; ; i++) {
    const next = cur.replace(/%[0-9a-f]{2}/gi, (m) => String.fromCharCode(parseInt(m.slice(1), 16)))
    if (next === cur) break
    if (i >= 20) return true
    forms.push(cur.replace(/(?:%[0-9a-f]{2})+/gi, (run) => { try { return decodeURIComponent(run) } catch { return run } }))
    forms.push(next)
    cur = next
  }
  const lower = forms.map((f) => f.toLowerCase())
  // 網址任何地方（含 query 裡的信箱）出現收件網域就拿掉
  return PERSONAL_LINK.some((re) => forms.some((f) => re.test(f)) || re.test(text)) || domains.some((d) => lower.some((f) => f.includes(d)) || host === d || host.endsWith('.' + d))
}

// 本機圖：只認圖檔，而且是 /api/img/<檔名> 這一種寫法；回傳網址裡的檔名（還沒解碼）
function localImage(src: string) {
  const name = src.match(LOCAL_IMG)?.[1]
  if (!name) return null
  try { return IMAGE_EXT.test(decodeURIComponent(name)) ? name : null } catch { return null }
}

type Mark = { start: number; end: number; note: string | null }
type Point = { o: number; off: number }
const before = (a: Point, b: Point) => a.o < b.o || (a.o === b.o && a.off <= b.off)

// 判斷與輸出都在同一棵解析樹上做：判斷看到的屬性就是會輸出的屬性，不會被藏在別的屬性值裡的字騙
function serialize(html: string, o: { marks: Mark[]; notes: boolean; convert: ((s: string) => string) | null; code: string | null; domains: string[] }) {
  const root = parseHtmlTree(html)
  const domains = o.domains.map((d) => d.trim().toLowerCase()).filter(Boolean)
  const text = (n: Node) => o.convert ? o.convert(n.text) : n.text
  const { T, nodes, ni, off } = indexTree(root, { children: (n) => n.children, tag: (n) => n.tag, attr: (n, k) => n.attrs[k] ?? null, text })
  // 每個文字節點依文件順序編號，劃線的起訖點換成（第幾個文字節點, 節點內位置）
  const order = new Map<Node, number>()
  const walk = (n: Node) => { if (n.tag === '#text') order.set(n, order.size); else n.children.forEach(walk) }
  walk(root)
  const ranges = o.marks
    .filter((m) => Number.isInteger(m.start) && Number.isInteger(m.end) && m.start >= 0 && m.start < m.end && m.end <= T.length)
    .map((m) => ({
      from: { o: order.get(nodes[ni[m.start]])!, off: off[m.start] },
      to: { o: order.get(nodes[ni[m.end - 1]])!, off: off[m.end - 1] + 1 },
      note: o.notes && m.note ? m.note : null,
    }))
    .sort((a, b) => a.from.o - b.from.o || a.from.off - b.from.off)
  const out: string[] = []
  const textNode = (n: Node, plain: boolean) => {
    const s = text(n), at = order.get(n)!
    if (plain) return void out.push(esc(s))
    const cuts = new Set([0, s.length])
    for (const r of ranges) {
      if (r.from.o === at) cuts.add(r.from.off)
      if (r.to.o === at) cuts.add(r.to.off)
    }
    const pos = [...cuts].sort((a, b) => a - b)
    let open = false
    for (let i = 0; i < pos.length - 1; i++) {
      const a = pos[i], b = pos[i + 1]
      const covered = ranges.some((r) => before(r.from, { o: at, off: a }) && before({ o: at, off: b }, r.to))
      if (covered && !open) { out.push('<mark>'); open = true }
      if (!covered && open) { out.push('</mark>'); open = false }
      out.push(esc(s.slice(a, b)))
      const ending = ranges.filter((r) => r.to.o === at && r.to.off === b)
      if (open && ending.length) { out.push('</mark>'); open = false }
      for (const r of ending) if (r.note) out.push(`<span class="note">備註：${esc(r.note)}</span>`)
    }
    if (open) out.push('</mark>')
  }
  const attrs = (n: Node) => Object.entries(n.attrs)
    .filter(([k]) => !DROP_ATTR.test(k))
    .map(([k, v]) => v === (true as unknown) ? ` ${k}` : ` ${k}="${esc(String(v))}"`).join('')
  const node = (n: Node, inLink: boolean, plain: boolean) => {
    if (n.tag === '#text') return textNode(n, plain)
    if (DROP.has(n.tag)) return
    const kids = (link: boolean, p: boolean) => n.children.forEach((c) => node(c, link, p))
    // data-ui 是介面字：索引不算它，也不疊劃線
    const ui = plain || n.attrs['data-ui'] !== undefined
    if (n.tag === 'img') {
      const src = urlOf(n.attrs.src)
      const local = localImage(src)
      // 外部圖網址本身是個人的（開信追蹤小圖常夾收件信箱）：整張丟掉，不做成連結
      const remote = /^https?:/i.test(src) && !personal(src, '', domains)
      // 只拿掉個人連結（沒給碼）時，圖片照原網址留著
      if (!o.code) { if (local || remote) out.push(`<img src="${esc(src)}"${attrs(n)}>`) }
      else if (local) out.push(`<img src="${esc(`/s/${o.code}/img/${local}`)}"${attrs(n)}>`)
      // 外部圖不載入：換成「查看原圖」；已在連結裡就只留字，不做巢狀連結
      else if (remote) out.push(inLink ? '〔圖片〕' : `<a href="${esc(src)}" target="_blank" rel="noreferrer noopener">查看原圖</a>`)
      return
    }
    if (n.tag === 'a' && n.attrs.href !== undefined) {
      const href = urlOf(n.attrs.href)
      if (inLink || personal(href, textOf(n), domains)) return kids(inLink, ui)
      out.push(`<a href="${esc(href)}"${attrs(n)}>`)
      kids(true, ui)
      return void out.push('</a>')
    }
    out.push(`<${n.tag}${attrs(n)}>`)
    if (VOID.has(n.tag)) return
    kids(inLink, ui)
    out.push(`</${n.tag}>`)
  }
  // 最外層是解析時包的 <tandem-root>，不輸出
  for (const c of root.children) c.children.forEach((n) => node(n, false, false))
  return out.join('')
}

// 解析不了的文章：只送純文字段落，不帶任何標籤、連結、圖片、劃線
function plainText(html: string, convert: ((s: string) => string) | null) {
  let t = ''
  try { t = docText(html) } catch { /* 連純文字都取不出來就整篇不送 */ }
  if (convert) t = convert(t)
  return t.split(/\n+/).map((p) => p.trim()).filter(Boolean).map((p) => `<p>${esc(p)}</p>`).join('\n')
}

export function stripPersonalLinks(html: string, domains: string[]): string {
  try {
    return serialize(html, { marks: [], notes: false, convert: null, code: null, domains })
  } catch {
    return plainText(html, null)
  }
}

export function shareImages(html: string): Set<string> {
  const out = new Set<string>()
  let root: Node
  try { root = parseHtmlTree(html) } catch { return out } // 解析不了的文章不給任何圖
  const walk = (n: Node) => {
    if (DROP.has(n.tag)) return
    if (n.tag === 'img') {
      const name = localImage(urlOf(n.attrs.src))
      if (name) out.add(decodeURIComponent(name))
    }
    n.children.forEach(walk)
  }
  walk(root)
  return out
}

const STYLE = `
:root{color-scheme:light dark;--card:#fff;--ink:#1a1a1a;--ink-2:#4d4d4d;--ink-3:#6e6e6e;--rule:#e6e0db;--blue:#1d5fa8;--mark:rgba(242,183,5,.42);--note-bg:rgba(29,95,168,.08);--tape:#2a1c15}
@media (prefers-color-scheme:dark){:root{--card:#1d1612;--ink:#e8ded6;--ink-2:#c9bcb2;--ink-3:#a8998d;--rule:#3a2a21;--blue:#6aa2e6;--note-bg:rgba(106,162,230,.14);--tape:#120c09}img{filter:brightness(.85)}}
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
.note{color:var(--ink-2);background:var(--note-bg);border-radius:4px;padding:.05em .4em;font-size:.85em;margin-left:.3em}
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

// stripDomains：收件網域。拿掉個人連結跟疊劃線在同一次輸出裡做，看的是同一棵樹
export function sharePage(o: { code: string; title: string; author: string | null; html: string; marks: Mark[] | null; notes: boolean; s2t: boolean; stripDomains?: string[] }): string {
  const convert = o.s2t ? s2t : null
  let content: string
  try {
    content = serialize(o.html, { marks: o.marks ?? [], notes: o.marks !== null && o.notes, convert, code: o.code, domains: o.stripDomains ?? [] })
  } catch {
    content = plainText(o.html, convert)
  }
  const title = convert ? convert(o.title) : o.title
  const author = o.author ? (convert ? convert(o.author) : o.author) : ''
  // 文章一開頭就是同名標題：頁首不再重複
  const first = content.match(/^\s*<h[1-6]\b[^>]*>([\s\S]*?)<\/h[1-6]>/)?.[1]
  const squash = (s: string) => s.replace(/<[^>]*>/g, '').replace(/&[a-z]+;|&#\w+;|\s/gi, '')
  const repeated = first !== undefined && squash(first) === squash(esc(title))
  const head = `${repeated ? '' : `<h1>${esc(title)}</h1>`}${author ? `<p>${esc(author)}</p>` : ''}`
  return doc(title, `${head ? `<header>${head}</header>` : ''}
<article>${content}</article>
<footer>由並讀分享</footer>`)
}

export function notFoundPage(): string {
  return doc('並讀', '<p>這個分享已關閉或不存在</p>')
}
