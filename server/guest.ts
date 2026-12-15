// 訪客閱讀器：分享網址打開的是並讀本身。這裡只放純函式，路由在 main.ts。
// 只讀不寫：不准用 itemDetail（它會帶私人欄位，還會在讀取時配書庫編號）
import { parseHtmlTree, type Node } from './marks.ts'
import { indexTree, indexWords } from '../shared/mark-index.ts'
import { GREETING_BLOCK, NEWSLETTER, isGreeting, s2t, type guestArticle } from './share-page.ts'

export const GUEST_CSP = "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self'; font-src 'self'; connect-src 'self'; media-src 'none'; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"

// 預覽程式各一段：同時寫 Allow 與 Disallow，只寫 Allow 的話這段不繼承總則，會整站放行
const PREVIEW_BOTS = ['Twitterbot', 'facebookexternalhit', 'Facebot', 'Discordbot', 'TelegramBot', 'Slackbot', 'LinkedInBot', 'Applebot', 'WhatsApp']
export const ROBOTS = [...PREVIEW_BOTS.flatMap((b) => [`User-agent: ${b}`, 'Allow: /s/', 'Disallow: /', '']), 'User-agent: *', 'Disallow: /', ''].join('\n')

type Convert = ((s: string) => string) | null
const esc = (s: string) => s.replace(/[\r\n]+/g, ' ').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;')

export function guestItem(v: { kind?: string; title: string; author: string; lang: string; meta: string }, s: { marks: boolean; notes: boolean; s2t: boolean }) {
  const m = JSON.parse(v.meta)
  const c = (t: string) => s.s2t ? s2t(t) : t
  const title = c(v.title)
  const subsOf = (list: unknown) => Array.isArray(list) && list.length ? { subs: list.map((x: { title: string; id: string }) => ({ title: c(String(x.title)), id: String(x.id) })) } : {}
  const epub = v.kind === 'epub'
  // 電子書照書目的章節（只給標題、字數、小節），不給書內檔名
  const chapters = epub
    ? (Array.isArray(m.chapters) ? m.chapters : []).map((x: any) => ({ title: c(String(x.title ?? '')), chars: Number(x.chars) || 0, ...subsOf(x.subs) }))
    : [{ title, chars: 0, ...subsOf(m.subs) }]
  const kind = epub ? 'epub' as const : 'md' as const
  return {
    kind, realKind: kind, title, author: c(v.author ?? ''), lang: v.lang,
    bilingual: !!m.bilingual, imageBook: !!m.imageBook, simplified: !!m.simplified,
    chapters,
    audio: null, cover: null, progress: null,
    settings: { s2t: s.s2t }, share: { marks: s.marks, notes: s.marks && s.notes },
  }
}

// 一章分享出去的文字：T 是前端數字的方式，at 把核對用的位置換成這份 HTML 的位置，quote 從這份 HTML 切出看得到的字
export type GuestChapter = { T: string; at: (start: number, end: number) => [number, number] | null; quote: (start: number, end: number) => string }

// 跟 indexTree 用同一套略過規則走一次，記下看得到的文字節點，才能把字數位置換回原文（含標點）
function textQuoter(html: string, convert: Convert) {
  const root = parseHtmlTree(html)
  const text = (n: Node) => convert ? convert(n.text) : n.text
  const ix = indexTree(root, { children: (n) => n.children, tag: (n) => n.tag, attr: (n, k) => n.attrs[k] ?? null, text })
  const all: Node[] = []
  const hasAnchor = (n: Node): boolean => n.children.some((c) => c.tag === 'a' || hasAnchor(c))
  const walk = (n: Node) => {
    if (n.tag === 'script' || n.tag === 'style' || n.tag === 'template' || n.attrs['data-ui'] !== undefined) return
    if (n.tag === 'a' && (n.attrs.role === 'doc-noteref' || /noteref/.test(n.attrs['epub:type'] ?? ''))) return
    if (n.tag === 'sup' && hasAnchor(n)) return
    if (n.tag === '#text') all.push(n)
    else n.children.forEach(walk)
  }
  walk(root)
  const order = new Map(all.map((n, i) => [n, i]))
  const quote = (start: number, end: number) => {
    if (!(start >= 0 && start < end && end <= ix.T.length)) return ''
    const a = order.get(ix.nodes[ix.ni[start]]), b = order.get(ix.nodes[ix.ni[end - 1]])
    if (a === undefined || b === undefined) return ''
    const oa = ix.off[start], last = text(all[b]), ob = ix.off[end - 1] + ((last.codePointAt(ix.off[end - 1]) ?? 0) > 0xffff ? 2 : 1)
    let s = ''
    for (let i = a; i <= b; i++) {
      const t = text(all[i])
      s += t.slice(i === a ? oa : 0, i === b ? ob : t.length)
    }
    return s.replace(/\s+/g, ' ').trim().slice(0, 2000)
  }
  return { T: ix.T, quote }
}

export function mdChapter(a: ReturnType<typeof guestArticle>, convert: Convert): GuestChapter {
  let q: ReturnType<typeof textQuoter> | null = null
  return { T: a.T, at: a.at, quote: (s, e) => { try { q ??= textQuoter(a.html, convert); return q.quote(s, e) } catch { return '' } } }
}

// epub 訪客版只改網址不改字，位置不用換算
export function epubChapter(html: string, convert: Convert): GuestChapter {
  const q = textQuoter(html, convert)
  return { T: q.T, at: (s, e) => (Number.isInteger(s) && Number.isInteger(e) && s >= 0 && s < e && e <= q.T.length ? [s, e] : null), quote: q.quote }
}

type Stored = { ch: number; start: number; end: number; quote: string; note: string | null; unresolved: boolean }
// 資料庫位置是劃線當下的簡轉繁設定數的，分享的設定可能不同：先用引文核對，不對就用引文在同一章重找唯一一處，找不到不送。
// 引文從分享出去的那份文字切，不送資料庫存的原引文
export function guestMarks(rows: Stored[], chapters: Map<number, GuestChapter>, o: { marks: boolean; notes: boolean; convert: Convert }) {
  if (!o.marks) return []
  const out: { ch: number; start: number; end: number; quote: string; note?: string }[] = []
  for (const r of rows) {
    if (r.unresolved) continue
    const a = chapters.get(r.ch)
    if (!a) continue
    const q = indexWords(o.convert ? o.convert(r.quote) : r.quote)
    if (!q) continue
    // 引文存到 2000 字就截斷：只能比開頭
    const cut = r.quote.length === 2000
    let start = r.start, end = r.end
    const ok = cut ? a.T.startsWith(q, start) && end > start : a.T.slice(start, end) === q && end - start === q.length
    if (!ok) {
      if (cut) continue
      const k = a.T.indexOf(q)
      if (k < 0 || a.T.indexOf(q, k + 1) >= 0) continue
      start = k; end = k + q.length
    }
    const at = a.at(start, end)
    if (!at) continue
    const quote = a.quote(at[0], at[1])
    if (!quote) continue
    out.push({ ch: r.ch, start: at[0], end: at[1], quote, ...(o.notes && r.note ? { note: r.note } : {}) })
  }
  return out.sort((x, y) => x.ch - y.ch || x.start - y.start || x.end - y.end)
}

// ---------- 訪客 epub：書內網址只准留在這個分享底下 ----------
// 書裡的路徑（壓縮檔內）：正規化後跳出書根、絕對路徑、帶協定的一律不給網址
export const safeBookPath = (p: string) => !(p.startsWith('..') || p.startsWith('/') || p.includes('://') || p.includes('\\') || p === '.' || p === '')

// 碼點超出範圍或是代理區：換成 U+FFFD，不要讓整章壞掉
const cp = (n: number) => (n > 0 && n <= 0x10ffff && !(n >= 0xd800 && n <= 0xdfff) ? String.fromCodePoint(n) : '�')
const decodeEntities = (v: string) => v
  .replace(/&#x([0-9a-f]+);?/gi, (_m, h) => cp(parseInt(h, 16)))
  .replace(/&#(\d+);?/g, (_m, d) => cp(Number(d)))
  .replace(/&(amp|quot|apos|lt|gt|colon|sol|period|tab|newline);/gi, (_m, n: string) => ({ amp: '&', quot: '"', apos: "'", lt: '<', gt: '>', colon: ':', sol: '/', period: '.', tab: '\t', newline: '\n' } as Record<string, string>)[n.toLowerCase()])

// 只輸出白名單裡的標籤：書會用到的排版、表格、ruby、SVG、MathML。不在名單的標籤拿掉、裡面的字照留（劃線位置不變）
const TAGS = new Set(`a abbr address article aside b bdi bdo big blockquote br caption center cite code col colgroup dd del dfn div dl dt em figcaption figure font footer h1 h2 h3 h4 h5 h6 header hgroup hr i img ins kbd li main mark nav ol p pre q rb rp rt rtc ruby s samp section small span strike strong sub sup table tbody td template tfoot th thead time tr tt u ul var wbr
svg g path rect circle ellipse line polyline polygon text tspan textpath image use defs symbol clippath lineargradient radialgradient stop marker pattern mask desc
math mi mn mo ms mtext mspace mrow mfrac msqrt mroot msub msup msubsup munder mover munderover mtable mtr mtd mstyle mpadded mphantom menclose semantics annotation`.split(/\s+/))
// 瀏覽器當純文字讀的標籤：改成 span，兩邊才會切出同樣的標籤（字照留）
const RAW_TAG = new Set(['title', 'textarea', 'xmp', 'noembed', 'noframes', 'noscript', 'plaintext', 'iframe'])
// 連內容一起拿掉：內容不是給人讀的字，劃線索引本來就跳過
const DROP_WITH_BODY = new Set(['script', 'style'])
// 白名單屬性（網址類另外檢查）；data-、aria- 開頭的照留
const ATTRS = new Set(`class id title lang xml:lang dir style alt width height colspan rowspan span align valign start reversed type value role epub:type datetime cite abbr scope headers
href xlink:href src poster
xmlns xmlns:xlink xmlns:epub viewbox preserveaspectratio d x y x1 x2 y1 y2 cx cy r rx ry points transform fill stroke stroke-width stroke-linecap stroke-linejoin stroke-dasharray opacity fill-opacity stroke-opacity fill-rule clip-rule font-size font-family font-weight font-style text-anchor dominant-baseline dx dy rotate offset stop-color stop-opacity gradientunits gradienttransform patternunits markerwidth markerheight refx refy orient
mathvariant mathsize displaystyle scriptlevel display stretchy fence separator lspace rspace accent accentunder linethickness columnalign rowalign encoding`.split(/\s+/))

// 純文字屬性：值只會被當成字，不進 CSS 解析器
const TEXT_ATTR = /^(title|alt|abbr|aria-[a-z0-9_.-]+|data-[a-z0-9_.-]+)$/
// SVG 呈現屬性會被當 CSS 讀：只准顏色字與數字
const PAINT_ATTR = /^(fill|stroke|stop-color|color|flood-color|lighting-color)$/
const PAINT_VALUE = /^(none|currentcolor|transparent|inherit|[a-z]+|#[0-9a-f]{3,8})$/i
// transform 類只准數字參數的函式：先拿掉每個函式，剩下的只能是空白與逗號。
// 不寫成一條重複整段的正規式，那種寫法遇到刻意構造的值會慢到指數級
const TRANSFORM_FN = /(matrix|translate|scale|rotate|skewx|skewy)\s*\([-+0-9.e,\s]*\)/gi
const okTransform = (v: string) => v.length <= 2000 && /^[\s,]*$/.test(v.replace(TRANSFORM_FN, ''))

type Tag = { end: boolean; name: string; attrs: [string, string | undefined][]; self: boolean; next: number } | null
// 照 HTML5 的讀法逐字讀一個標籤：只有等號後第一個字是引號才算引號值；沒引號的值遇空白或 > 結束，裡面的引號是普通字。
// 讀到結尾還沒結束的標籤，瀏覽器整個丟掉：回 null
function readTag(html: string, i: number): Tag {
  const end = html[i + 1] === '/'
  let j = i + (end ? 2 : 1)
  const ws = (c: string | undefined) => c === ' ' || c === '\t' || c === '\n' || c === '\f' || c === '\r'
  let name = ''
  while (j < html.length && !ws(html[j]) && html[j] !== '/' && html[j] !== '>') name += html[j++]
  const attrs: [string, string | undefined][] = []
  let self = false
  for (;;) {
    while (j < html.length && (ws(html[j]) || html[j] === '/')) { self = html[j] === '/'; j++ }
    if (j >= html.length) return null
    if (html[j] === '>') return { end, name: name.toLowerCase(), attrs, self, next: j + 1 }
    self = false
    let key = html[j++]
    while (j < html.length && !ws(html[j]) && html[j] !== '/' && html[j] !== '>' && html[j] !== '=') key += html[j++]
    while (j < html.length && ws(html[j])) j++
    if (html[j] !== '=') { attrs.push([key.toLowerCase(), undefined]); continue }
    j++
    while (j < html.length && ws(html[j])) j++
    let v = ''
    if (html[j] === '"' || html[j] === "'") {
      const q = html[j++]
      const k = html.indexOf(q, j)
      if (k < 0) return null
      v = html.slice(j, k); j = k + 1
    } else {
      while (j < html.length && !ws(html[j]) && html[j] !== '>') v += html[j++]
    }
    attrs.push([key.toLowerCase(), v])
  }
}

// 訪客電子書的一章：從頭往後讀，只輸出白名單標籤、白名單屬性和文字。註解只在文字裡認，不成標籤的 < 變 &lt;，
// 瀏覽器讀到的標籤就是這裡檢查過的那些。網址類屬性只准指到這個分享底下（a 另外准外連與錨點）
export function guestBookHtml(html: string, code: string) {
  const mine = `/s/${code}/`
  // 只認安全字元：沒有 &（實體）、引號、空白、..
  const inShare = (v: string) => v.startsWith(mine) && /^[A-Za-z0-9/_.%~-]+(\?[A-Za-z0-9=._-]*)?$/.test(v) && !/\.\.|%2e|%5c/i.test(v)
  const attr = (v: string) => v.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  let out = ''
  let i = 0
  while (i < html.length) {
    const lt = html.indexOf('<', i)
    if (lt < 0) { out += html.slice(i); break }
    out += html.slice(i, lt)
    i = lt
    if (html.startsWith('<!--', i)) {
      // <!--> 與 <!---> 也算結束
      if (html[i + 4] === '>') { i += 5; continue }
      if (html.startsWith('->', i + 4)) { i += 6; continue }
      const e1 = html.indexOf('-->', i + 4), e2 = html.indexOf('--!>', i + 4)
      const e = e1 < 0 ? e2 : e2 < 0 ? e1 : Math.min(e1, e2)
      i = e < 0 ? html.length : e + (e === e2 ? 4 : 3)
      continue
    }
    const c = html[i + 1] ?? ''
    if (c === '!' || c === '?' || (c === '/' && !/[a-z]/i.test(html[i + 2] ?? ''))) {
      // 宣告、處理指令、怪的結束標籤：瀏覽器當註解讀到下一個 >
      if (c === '/' && html[i + 2] === '>') { i += 3; continue }
      const e = html.indexOf('>', i)
      i = e < 0 ? html.length : e + 1
      continue
    }
    if (!/[a-z]/i.test(c) && c !== '/') { out += '&lt;'; i++; continue }
    const t = readTag(html, i)
    if (!t) break
    i = t.next
    if (!t.end && DROP_WITH_BODY.has(t.name)) {
      // 瀏覽器要讀到 </style 後面接空白、/ 或 > 才算結束；沒結束就到章尾
      // 直接在原字串上不分大小寫找：先轉小寫再回切，遇到 İ 這類變長的字會錯位
      const re = new RegExp(`</${t.name}[\\t\\n\\f\\r />]`, 'gi')
      re.lastIndex = i
      const m = re.exec(html)
      if (!m) break
      const close = readTag(html, m.index)
      if (!close) break
      i = close.next
      continue
    }
    const name = RAW_TAG.has(t.name) ? 'span' : t.name
    if (!TAGS.has(name)) continue
    if (t.end) { out += `</${name}>`; continue }
    const attrs: string[] = []
    let external = false
    for (const [key, raw] of t.attrs) {
      if (!(ATTRS.has(key) || /^(data|aria)-[a-z0-9_.-]+$/.test(key))) continue
      if (raw === undefined) { attrs.push(key); continue }
      const v = decodeEntities(raw).replace(/[\t\n\r]/g, '').trim()
      // 輸出的是這裡解過再跳脫的值，瀏覽器看到的就是這裡檢查的；解不開的實體會變成字面上的 &
      if (/url\s*\(|image-set|@import|expression/i.test(v)) continue
      // 網址類屬性下面另有更嚴的檢查；其餘不是純文字的屬性：
      if (!TEXT_ATTR.test(key) && !/^(href|xlink:href|src|poster)$/.test(key)) {
        // 不是純文字的屬性：反斜線（CSS 跳脫）、解不開的實體一律不要；style 以外不准任何函式括號（transform 另外看）
        if (/[\\&]/.test(v)) continue
        if (PAINT_ATTR.test(key) && !PAINT_VALUE.test(v)) continue
        if (/transform$/.test(key) ? !okTransform(v) : key !== 'style' && /\(/.test(v)) continue
      }
      if (key === 'href' || key === 'xlink:href') {
        if (v.startsWith('#') && /^#[\p{L}\p{N}_-]*$/u.test(v)) attrs.push(`${key}="${v}"`)
        else if (inShare(v)) attrs.push(`${key}="${v}"`)
        else if (name === 'a' && /^(https?:\/\/|mailto:)[^\s"<>]*$/i.test(v)) { attrs.push(`${key}="${attr(v)}"`); external = /^https?:/i.test(v) }
        else if (name === 'a') attrs.push(`${key}="#"`)
        continue
      }
      if (key === 'src' || key === 'poster') {
        if (inShare(v)) attrs.push(`${key}="${v}"`)
        continue
      }
      attrs.push(`${key}="${attr(v)}"`)
    }
    if (external) attrs.push('target="_blank"', 'rel="noreferrer noopener"')
    out += `<${name}${attrs.map((x) => ' ' + x).join('')}${t.self ? ' /' : ''}>`
  }
  return out
}

// CSS：跳脫成英文字母的先還原（\75 rl( 也是 url(），image-set 與 @import 直接作廢，url() 不在這個分享底下的清空
export function guardCss(css: string, code: string) {
  const mine = `/s/${code}/file/`
  let s = css
    .replace(/\\([0-9a-f]{1,6})\s?/gi, (m, h) => { const c = parseInt(h, 16); return (c >= 0x30 && c <= 0x39) || (c >= 0x41 && c <= 0x5a) || (c >= 0x61 && c <= 0x7a) || c === 0x28 || c === 0x2d ? String.fromCharCode(c) : m })
    .replace(/\\([a-z(-])/gi, '$1')
    .replace(/(-webkit-)?image-set\s*\([^)]*\)/gi, 'none')
    .replace(/(-webkit-)?image-set\s*\(/gi, 'x-dropped(')
    .replace(/@import[^;]*;?/gi, '')
  let out = ''
  for (;;) {
    const k = s.search(/url\s*\(/i)
    if (k < 0) { out += s; break }
    out += s.slice(0, k)
    let i = s.indexOf('(', k) + 1
    while (/\s/.test(s[i] ?? '')) i++
    let v = '', j: number
    const q = s[i]
    if (q === '"' || q === "'") {
      j = i + 1
      while (j < s.length && s[j] !== q) j += s[j] === '\\' ? 2 : 1
      v = s.slice(i + 1, j)
      j = s.indexOf(')', j)
    } else {
      j = s.indexOf(')', i)
      v = s.slice(i, j < 0 ? s.length : j).trim()
    }
    const ok = v.startsWith(mine) && !/\.\.|%2e|\\|["'\s]/i.test(v)
    out += ok ? `url("${v}")` : 'url("")'
    if (j < 0) break
    s = s.slice(j + 1)
  }
  return out
}

// 預覽描述挑哪一章：第一個夠長的（跳過封面、目錄、版權頁）；都不夠長就挑最長的；全書沒字（圖片書）就不挑
const PREVIEW_CHARS = 200
export function previewChapter(chapters: { chars: number }[]): number | null {
  const first = chapters.findIndex((c) => c.chars >= PREVIEW_CHARS)
  if (first >= 0) return first
  let best: number | null = null
  chapters.forEach((c, i) => { if (c.chars > 0 && (best === null || c.chars > chapters[best].chars)) best = i })
  return best
}

const BLOCK = new Set(['p', 'li', 'blockquote', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'div', 'td', 'th', 'pre', 'dd', 'dt', 'figcaption', 'section', 'article', 'tr', 'ul', 'ol', 'table'])
const LINKY = /https?:\/\/|www\.|[\w.+-]+@[\w-]+(\.[\w-]+)+/i
const squash = (s: string) => s.replace(/\s/g, '')

// 預覽描述：會被各家軟體永久存起來，取字比內文嚴。輸入是已消毒的訪客 HTML
export function describe(html: string, o: { title: string; domains: string[]; convert: Convert; headings?: boolean }) {
  let root: Node
  try { root = parseHtmlTree(html) } catch { return '' }
  // plain：這段和它外層的區塊都是 p 或 div，才可能是稱呼
  const blocks: { tag: string; plain: boolean; text: string; firstBreak: number }[] = []
  let cur = ''
  let firstBreak: number | undefined
  const flush = (tag: string, plain: boolean) => {
    if (cur.trim()) blocks.push({ tag, plain, text: cur, firstBreak: firstBreak ?? cur.length })
    cur = ''
    firstBreak = undefined
  }
  const walk = (n: Node, tag: string, plain: boolean) => {
    if (n.tag === '#text') return void (cur += n.text)
    if (n.attrs['data-ui'] !== undefined) return
    if (n.tag === 'br') firstBreak ??= cur.length
    if (!BLOCK.has(n.tag)) return void n.children.forEach((c) => walk(c, tag, plain))
    const inner = plain && GREETING_BLOCK.has(n.tag)
    flush(tag, plain)
    n.children.forEach((c) => walk(c, n.tag, inner))
    flush(n.tag, inner)
  }
  walk(root, 'p', true)
  flush('p', true)
  const domains = o.domains.map((d) => d.trim().toLowerCase()).filter(Boolean)
  const title = squash(o.title)
  const parts: string[] = []
  const normalize = (s: string) => s.replace(/\s+/g, ' ').trim()
  for (const b of blocks) {
    let text = normalize(b.text)
    // headings: false＝電子書：章節開頭的標題一律跳過
    if (/^h[1-6]$/.test(b.tag) && (o.headings === false || squash(o.convert ? o.convert(text) : text) === title)) continue
    const lower = text.toLowerCase()
    if (NEWSLETTER.test(text) || domains.some((d) => lower.includes(d))) continue
    // 稱呼可能獨立成段，也可能只用第一個 br 隔開正文。
    // 只看第一個有字的一般段落；引文、程式碼這類照留
    if (!parts.length && b.plain) {
      const line = normalize(b.text.slice(0, b.firstBreak))
      if (isGreeting(line)) text = normalize(b.text.slice(b.firstBreak))
    }
    const sentences = text.match(/[^。！？!?；;]+[。！？!?；;]*/g) ?? []
    const kept = sentences.filter((x) => !LINKY.test(x)).map((x) => x.trim()).filter(Boolean)
    if (kept.length) parts.push(kept.join(''))
    if (parts.join(' ').length > 200) break
  }
  let d = parts.join(' ')
  if (o.convert) d = o.convert(d)
  const chars = [...d]
  return chars.length > 120 ? chars.slice(0, 120).join('') + '…' : d
}

// 預覽大圖：第一張本站圖片，只挑各家都吃的格式；ok 再過一次圖片白名單
export function firstImage(html: string, code: string, ok: (name: string) => boolean): string | null {
  let root: Node
  try { root = parseHtmlTree(html) } catch { return null }
  const prefix = `/s/${code}/img/`
  let found: string | null = null
  const walk = (n: Node) => {
    if (found) return
    if (n.tag === 'img' && typeof n.attrs.src === 'string' && n.attrs.src.startsWith(prefix)) {
      const enc = n.attrs.src.slice(prefix.length)
      let name = ''
      try { name = decodeURIComponent(enc) } catch { name = '' }
      if (name && /\.(png|jpe?g|webp)$/i.test(name) && ok(name)) found = n.attrs.src
      return
    }
    n.children.forEach(walk)
  }
  walk(root)
  return found
}

// 閱讀器外殼改成訪客版：拿掉帶登入憑證的 manifest 與 App 圖示、小圖示指到 /s/ 裡、寫入預覽欄位
export function guestPage(index: string, o: { code: string; publicBase: string; title: string; author: string; description: string; image: string | null; locale: string }) {
  const url = `${o.publicBase}/s/${o.code}`
  // 預覽標題帶作者；沒作者或標題已含作者就不加
  const title = o.author && !o.title.includes(o.author) ? `${o.title}｜${o.author}` : o.title
  const image = o.image ? `${o.publicBase}${o.image}` : `${o.publicBase}/s/og.png`
  const meta = (k: 'name' | 'property', key: string, v: string) => `<meta ${k}="${key}" content="${esc(v)}">`
  const head = [
    meta('name', 'tandem-guest', o.code),
    meta('name', 'robots', 'noindex, nofollow, noarchive'),
    meta('name', 'referrer', 'no-referrer'),
    ...(o.description ? [meta('name', 'description', o.description)] : []),
    meta('property', 'og:type', 'article'),
    meta('property', 'og:site_name', '並讀'),
    meta('property', 'og:title', title),
    ...(o.description ? [meta('property', 'og:description', o.description)] : []),
    meta('property', 'og:url', url),
    meta('property', 'og:locale', o.locale),
    meta('property', 'og:image', image),
    meta('property', 'og:image:alt', o.title),
    ...(o.image ? [] : [meta('property', 'og:image:width', '1200'), meta('property', 'og:image:height', '630')]),
    ...(o.author ? [meta('property', 'article:author', o.author)] : []),
    meta('name', 'twitter:card', 'summary_large_image'),
    meta('name', 'twitter:title', title),
    ...(o.description ? [meta('name', 'twitter:description', o.description)] : []),
    meta('name', 'twitter:image', image),
  ].join('\n    ')
  return index
    .replace(/[ \t]*<link\b[^>]*\brel=["']?(manifest|apple-touch-icon)\b[^>]*>\s*\n?/gi, '')
    .replace(/[ \t]*<link\b[^>]*\brel=["']?icon\b[^>]*>\s*\n?/gi, '')
    .replace(/<title>[\s\S]*?<\/title>/i, () => `<title>${esc(title)}</title>\n    <link rel="icon" href="/s/favicon.svg" type="image/svg+xml">\n    ${head}`)
}
