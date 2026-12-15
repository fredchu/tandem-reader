import { Converter } from 'opencc-js'
import { htmlMarkIndex, parseHtmlTree, type Node } from './marks.ts'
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
export const s2t = Converter({ from: 'cn', to: 'twp' })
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
// guest：訪客閱讀器用。輸出原文（簡轉繁交給前端做），位置照 convert 數；連結一律補 noreferrer
export const NEWSLETTER = /(在|於|用)?瀏覽器(中|裡)?(開啟|打開|查看|閱讀|觀看)|浏览器|view\s*(it\s*)?in\s*(your\s*)?browser|退訂|退订|取消訂閱|取消订阅|unsubscribe|manage\s+(your\s+)?(subscription|preferences|email)/i
// 稱呼：開頭是 Dear／Hi／Hello／親愛的，中間不准任何標點，只准最後一個字是逗號或冒號，40 字內。
// 中間有標點的（「Hi 大家好，今天…：」）是正文，不算
const GREETING = /^(?:(?:dear|hi|hello)\s+|[親亲][愛爱]的\s*)[^\s,，:：.。!！?？;；][^,，:：.。!！?？;；]*[,，:：]$/iu
export const isGreeting = (line: string) => GREETING.test(line) && [...line].length <= 40
// 只有一般段落裡的才可能是稱呼；引文、程式碼、清單、表格裡的不算
export const GREETING_BLOCK = new Set(['p', 'div'])
const TEXT_BLOCK = new Set(['p', 'li', 'blockquote', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'div', 'td', 'th', 'pre', 'dd', 'dt', 'figcaption', 'section', 'article', 'tr', 'ul', 'ol', 'table'])

// 訪客版拿掉開頭的電子報稱呼（跟預覽描述同一條規則）：跳過標題與「在瀏覽器開啟」這類段落後，
// 第一個有字的段落整段是稱呼就整段拿掉；只有第一個 br 前那行是稱呼就拿掉那行和 br。回傳要略過的節點
function greetingNodes(root: Node, domains: string[]): Set<Node> {
  // plain：這段和它外層的區塊都是 p 或 div；el：整段就是這個元素（中間沒夾別的區塊）
  type Block = { tag: string; plain: boolean; el: Node | null; text: string; nodes: { n: Node; at: number }[]; br: Node | null; brAt: number }
  const blocks: Block[] = []
  const fresh = (): Block => ({ tag: 'p', plain: true, el: null, text: '', nodes: [], br: null, brAt: -1 })
  let cur = fresh()
  let split = false
  const flush = (tag: string, plain: boolean, el: Node | null) => {
    if (cur.text.trim()) blocks.push({ ...cur, tag, plain, el })
    cur = fresh()
  }
  const walk = (n: Node, tag: string, plain: boolean) => {
    if (n.tag === '#text') { cur.nodes.push({ n, at: cur.text.length }); cur.text += n.text; return }
    if (n.attrs['data-ui'] !== undefined || DROP.has(n.tag)) return
    if (n.tag === 'br' && !cur.br) { cur.br = n; cur.brAt = cur.text.length }
    if (!TEXT_BLOCK.has(n.tag)) return void n.children.forEach((c) => walk(c, tag, plain))
    const inner = plain && GREETING_BLOCK.has(n.tag)
    flush(tag, plain, null)
    split = false
    n.children.forEach((c) => walk(c, n.tag, inner))
    // 裡面沒有別的區塊，這段文字就是整個元素
    const whole = !split
    flush(n.tag, inner, whole ? n : null)
    split = true
  }
  walk(root, 'p', true)
  flush('p', true, null)
  const normalize = (s: string) => s.replace(/\s+/g, ' ').trim()
  for (const b of blocks) {
    if (/^h[1-6]$/.test(b.tag)) continue
    const text = normalize(b.text), lower = text.toLowerCase()
    if (NEWSLETTER.test(text) || domains.some((d) => lower.includes(d))) continue
    // 第一個有字的段落不是一般段落（引文、程式碼…）：停，不往後找
    if (!b.plain) return new Set()
    const cut = b.br ? b.brAt : b.text.length
    if (!isGreeting(normalize(b.text.slice(0, cut)))) return new Set()
    // 稱呼那行的文字節點一定整個在 br 前面（br 是節點的分界）
    const skip = new Set(b.nodes.filter((x) => x.at < cut).map((x) => x.n))
    if (b.br) skip.add(b.br)
    // 整段都是稱呼：連段落元素一起拿掉，不留空段（字本來就不送，位置不受影響）
    else if (b.el) skip.add(b.el)
    return skip
  }
  return new Set()
}

function serialize(html: string, o: { marks: Mark[]; notes: boolean; convert: ((s: string) => string) | null; code: string | null; domains: string[]; guest?: boolean }) {
  const root = parseHtmlTree(html)
  const domains = o.domains.map((d) => d.trim().toLowerCase()).filter(Boolean)
  const text = (n: Node) => o.convert ? o.convert(n.text) : n.text
  const ix = indexTree(root, { children: (n) => n.children, tag: (n) => n.tag, attr: (n, k) => n.attrs[k] ?? null, text })
  const { T, nodes, ni, off } = ix
  const emitted = new Set<Node>()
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
  const skip = o.guest ? greetingNodes(root, domains) : new Set<Node>()
  const out: string[] = []
  const textNode = (n: Node, plain: boolean) => {
    const s = o.guest ? n.text : text(n), at = order.get(n)!
    if (plain) return void out.push(esc(s))
    emitted.add(n)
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
    if (skip.has(n)) return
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
      // 插進去的字包 data-ui：前端數字時跳過，劃線位置才不會被推開
      else if (remote) out.push(inLink ? '<span data-ui>〔圖片〕</span>' : `<a data-ui href="${esc(src)}" target="_blank" rel="noreferrer noopener">查看原圖</a>`)
      return
    }
    if (n.tag === 'a' && n.attrs.href !== undefined) {
      const href = urlOf(n.attrs.href)
      if (inLink || personal(href, textOf(n), domains)) return kids(inLink, ui)
      out.push(o.guest
        ? `<a href="${esc(href)}"${attrs({ ...n, attrs: Object.fromEntries(Object.entries(n.attrs).filter(([k]) => !/^(target|rel)$/i.test(k))) })} target="_blank" rel="noreferrer noopener">`
        : `<a href="${esc(href)}"${attrs(n)}>`)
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
  return { html: out.join(''), ix, emitted }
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
    return serialize(html, { marks: [], notes: false, convert: null, code: null, domains }).html
  } catch {
    return plainText(html, null)
  }
}

// 訪客閱讀器的內文：消毒規則同分享頁，輸出原文。T 是原始 HTML 依 convert 數出來的字；
// at(start, end) 把 T 上的位置換成「送出去那份 HTML」上前端會數到的位置，對不上回 null
export function guestArticle(html: string, o: { code: string; domains: string[]; convert: ((s: string) => string) | null }) {
  let r: ReturnType<typeof serialize>
  try {
    r = serialize(html, { marks: [], notes: false, convert: o.convert, code: o.code, domains: o.domains, guest: true })
  } catch {
    return { html: plainText(html, null), T: '', at: (_start: number, _end: number): [number, number] | null => null }
  }
  const { ix, emitted } = r
  // 留下來的字依序串起來，記住每個原始位置在新串裡第幾個；被丟掉的字記 -1
  const to = new Int32Array(ix.T.length)
  let kept = ''
  for (let k = 0; k < ix.T.length; k++) {
    if (emitted.has(ix.nodes[ix.ni[k]])) { to[k] = kept.length; kept += ix.T[k] } else to[k] = -1
  }
  let T1: string | null
  try { T1 = htmlMarkIndex(r.html, o.convert ?? undefined).T } catch { T1 = null }
  const at = (start: number, end: number): [number, number] | null => {
    if (T1 === null || !(Number.isInteger(start) && Number.isInteger(end) && start >= 0 && start < end && end <= ix.T.length)) return null
    const q = ix.T.slice(start, end)
    if (T1 === kept) {
      const a = to[start], b = to[end - 1]
      return a >= 0 && b - a === end - start - 1 && T1.slice(a, b + 1) === q ? [a, b + 1] : null
    }
    // 重新解析後數法不同（例如連結拿掉後註腳上標改算進來）：用引文找，只認唯一一處
    const k = T1.indexOf(q)
    return k >= 0 && T1.indexOf(q, k + 1) < 0 ? [k, k + q.length] : null
  }
  return { html: r.html, T: ix.T, at }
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
    content = serialize(o.html, { marks: o.marks ?? [], notes: o.marks !== null && o.notes, convert, code: o.code, domains: o.stripDomains ?? [] }).html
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
