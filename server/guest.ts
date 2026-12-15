// 訪客閱讀器：分享網址打開的是並讀本身。這裡只放純函式，路由在 main.ts。
// 只讀不寫：不准用 itemDetail（它會帶私人欄位，還會在讀取時配書庫編號）
import { parseHtmlTree, type Node } from './marks.ts'
import { indexWords } from '../shared/mark-index.ts'
import { s2t, type guestArticle } from './share-page.ts'

export const GUEST_CSP = "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self'; font-src 'self'; connect-src 'self'; media-src 'none'; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"

// 預覽程式各一段：同時寫 Allow 與 Disallow，只寫 Allow 的話這段不繼承總則，會整站放行
const PREVIEW_BOTS = ['Twitterbot', 'facebookexternalhit', 'Facebot', 'Discordbot', 'TelegramBot', 'Slackbot', 'LinkedInBot', 'Applebot', 'WhatsApp']
export const ROBOTS = [...PREVIEW_BOTS.flatMap((b) => [`User-agent: ${b}`, 'Allow: /s/', 'Disallow: /', '']), 'User-agent: *', 'Disallow: /', ''].join('\n')

type Convert = ((s: string) => string) | null
const esc = (s: string) => s.replace(/[\r\n]+/g, ' ').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;')

export function guestItem(v: { title: string; author: string; lang: string; meta: string }, s: { marks: boolean; notes: boolean; s2t: boolean }) {
  const m = JSON.parse(v.meta)
  const c = (t: string) => s.s2t ? s2t(t) : t
  const title = c(v.title)
  const subs = Array.isArray(m.subs) && m.subs.length ? { subs: m.subs.map((x: { title: string; id: string }) => ({ title: c(String(x.title)), id: String(x.id) })) } : {}
  return {
    kind: 'md' as const, realKind: 'md' as const, title, author: c(v.author ?? ''), lang: v.lang,
    bilingual: !!m.bilingual, imageBook: !!m.imageBook, simplified: !!m.simplified,
    chapters: [{ title, chars: 0, ...subs }],
    audio: null, cover: null, progress: null,
    settings: { s2t: s.s2t }, share: { marks: s.marks, notes: s.marks && s.notes },
  }
}

type Stored = { ch: number; start: number; end: number; quote: string; note: string | null; unresolved: boolean }
// 資料庫位置是劃線當下的簡轉繁設定數的，分享的設定可能不同：先用引文核對，不對就用引文重找唯一一處，找不到不送
export function guestMarks(rows: Stored[], a: ReturnType<typeof guestArticle>, o: { marks: boolean; notes: boolean; convert: Convert }) {
  if (!o.marks) return []
  const out: { ch: number; start: number; end: number; note?: string }[] = []
  for (const r of rows) {
    if (r.unresolved || r.ch !== 0) continue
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
    out.push({ ch: 0, start: at[0], end: at[1], ...(o.notes && r.note ? { note: r.note } : {}) })
  }
  return out.sort((x, y) => x.start - y.start || x.end - y.end)
}

const BLOCK = new Set(['p', 'li', 'blockquote', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'div', 'td', 'th', 'pre', 'dd', 'dt', 'figcaption', 'section', 'article', 'tr', 'ul', 'ol', 'table'])
const NEWSLETTER = /(在|於|用)?瀏覽器(中|裡)?(開啟|打開|查看|閱讀|觀看)|浏览器|view\s*(it\s*)?in\s*(your\s*)?browser|退訂|退订|取消訂閱|取消订阅|unsubscribe|manage\s+(your\s+)?(subscription|preferences|email)/i
const GREETING = /^(?:(?:dear|hi|hello)\s+|[親亲][愛爱]的\s*)\S.*[,，:：]$/iu
const LINKY = /https?:\/\/|www\.|[\w.+-]+@[\w-]+(\.[\w-]+)+/i
const squash = (s: string) => s.replace(/\s/g, '')

// 預覽描述：會被各家軟體永久存起來，取字比內文嚴。輸入是已消毒的訪客 HTML
export function describe(html: string, o: { title: string; domains: string[]; convert: Convert }) {
  let root: Node
  try { root = parseHtmlTree(html) } catch { return '' }
  const blocks: { tag: string; text: string; firstBreak: number }[] = []
  let cur = ''
  let firstBreak: number | undefined
  const flush = (tag: string) => {
    if (cur.trim()) blocks.push({ tag, text: cur, firstBreak: firstBreak ?? cur.length })
    cur = ''
    firstBreak = undefined
  }
  const walk = (n: Node, tag: string) => {
    if (n.tag === '#text') return void (cur += n.text)
    if (n.attrs['data-ui'] !== undefined) return
    if (n.tag === 'br') firstBreak ??= cur.length
    if (BLOCK.has(n.tag)) { flush(tag); n.children.forEach((c) => walk(c, n.tag)); flush(n.tag) } else n.children.forEach((c) => walk(c, tag))
  }
  walk(root, 'p')
  flush('p')
  const domains = o.domains.map((d) => d.trim().toLowerCase()).filter(Boolean)
  const title = squash(o.title)
  const parts: string[] = []
  const normalize = (s: string) => s.replace(/\s+/g, ' ').trim()
  for (const b of blocks) {
    let text = normalize(b.text)
    if (/^h[1-6]$/.test(b.tag) && squash(o.convert ? o.convert(text) : text) === title) continue
    const lower = text.toLowerCase()
    if (NEWSLETTER.test(text) || domains.some((d) => lower.includes(d))) continue
    // 稱呼可能獨立成段，也可能只用第一個 br 隔開正文。
    if (!parts.length) {
      const line = normalize(b.text.slice(0, b.firstBreak))
      if (GREETING.test(line) && [...line].length <= 40) text = normalize(b.text.slice(b.firstBreak))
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
  const image = o.image ? `${o.publicBase}${o.image}` : `${o.publicBase}/s/og.png`
  const meta = (k: 'name' | 'property', key: string, v: string) => `<meta ${k}="${key}" content="${esc(v)}">`
  const head = [
    meta('name', 'tandem-guest', o.code),
    meta('name', 'robots', 'noindex, nofollow, noarchive'),
    meta('name', 'referrer', 'no-referrer'),
    ...(o.description ? [meta('name', 'description', o.description)] : []),
    meta('property', 'og:type', 'article'),
    meta('property', 'og:site_name', '並讀'),
    meta('property', 'og:title', o.title),
    ...(o.description ? [meta('property', 'og:description', o.description)] : []),
    meta('property', 'og:url', url),
    meta('property', 'og:locale', o.locale),
    meta('property', 'og:image', image),
    meta('property', 'og:image:alt', o.title),
    ...(o.image ? [] : [meta('property', 'og:image:width', '1200'), meta('property', 'og:image:height', '630')]),
    ...(o.author ? [meta('property', 'article:author', o.author)] : []),
    meta('name', 'twitter:card', 'summary_large_image'),
    meta('name', 'twitter:title', o.title),
    ...(o.description ? [meta('name', 'twitter:description', o.description)] : []),
    meta('name', 'twitter:image', image),
  ].join('\n    ')
  return index
    .replace(/[ \t]*<link\b[^>]*\brel=["']?(manifest|apple-touch-icon)\b[^>]*>\s*\n?/gi, '')
    .replace(/[ \t]*<link\b[^>]*\brel=["']?icon\b[^>]*>\s*\n?/gi, '')
    .replace(/<title>[\s\S]*?<\/title>/i, () => `<title>${esc(o.title)}</title>\n    <link rel="icon" href="/s/favicon.svg" type="image/svg+xml">\n    ${head}`)
}
