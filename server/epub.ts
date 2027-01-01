import yauzl from 'yauzl'
import { XMLParser } from 'fast-xml-parser'
import { posix } from 'node:path'
import { openSync, fstatSync, readSync, closeSync } from 'node:fs'
import { Readable } from 'node:stream'
import { setTimeout as delay } from 'node:timers/promises'

// 讀 EPUB：只讀壓縮檔的目錄，要哪個檔才解哪個，不整本解壓。
type Entry = yauzl.Entry
type ZipIndex = { zip: yauzl.ZipFile; entries: Map<string, Entry> }

const CACHE_MAX = 32
const cache = new Map<string, Promise<ZipIndex>>()
const closing = new Set<Promise<void>>()
let refreshing: Promise<void> | null = null

function cacheWait(name: string, fallback: number) {
  const value = Number(process.env[name] ?? fallback)
  return Number.isFinite(value) && value >= 0 ? value : fallback
}

function closeIndex(p: Promise<ZipIndex>): Promise<void> {
  const closed = new Promise<void>((resolve) => {
    let settled = false
    let zip: yauzl.ZipFile | undefined
    const finish = (error?: unknown) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      zip?.removeListener('close', onClose)
      zip?.removeListener('error', onError)
      if (error) console.warn('epub close warning', error)
      resolve()
    }
    const onClose = () => finish()
    const onError = (error: Error) => finish(error)
    // 把手本身甚至開檔 Promise 都可能失去回應，不能讓一本書鎖住所有閱讀請求。
    const timer = setTimeout(() => finish(new Error('close timed out')), cacheWait('TANDEM_EPUB_CLOSE_TIMEOUT_MS', 2000))
    void p.then((index) => {
      zip = index.zip
      if (!settled) {
        zip.once('close', onClose)
        zip.once('error', onError)
      }
      try { zip.close() } catch (error) { finish(error) }
    }, () => finish())
  })
  closing.add(closed)
  void closed.finally(() => closing.delete(closed)).catch(() => {})
  return closed
}

export function prepareForScan(): Promise<void> {
  if (refreshing) return refreshing
  const indexes = [...cache.values()]
  cache.clear()
  // 閱讀請求也要等這段空窗，否則剛關掉的檔案又被打開，SMB 仍會保留舊內容。
  refreshing = (async () => {
    await Promise.allSettled([...closing, ...indexes.map(closeIndex)])
    // SMB 的延遲關檔與屬性快取各約一秒，關檔後還需空窗才能看見 NAS 上的覆寫。
    await delay(cacheWait('TANDEM_SMB_CACHE_SETTLE_MS', 3000))
  })().finally(() => { refreshing = null })
  return refreshing
}

async function openIndex(file: string): Promise<ZipIndex> {
  while (refreshing) await refreshing
  const hit = cache.get(file)
  if (hit) {
    cache.delete(file)
    cache.set(file, hit)
    return hit
  }
  const p = openPrivateIndex(file)
  p.catch(() => { if (cache.get(file) === p) cache.delete(file) })
  cache.set(file, p)
  while (cache.size > CACHE_MAX) {
    const [k, v] = cache.entries().next().value!
    cache.delete(k)
    void closeIndex(v).catch(() => {})
  }
  return p
}

function openPrivateIndex(file: string) {
  return new Promise<ZipIndex>((resolve, reject) => {
    const onOpen = (err: Error | null, zip?: yauzl.ZipFile) => {
      // 有些書檔尾多了幾個多餘位元組（註解長度寫 0、後面卻還有東西），一般閱讀器都容忍：當作檔案短一點再開一次
      const m = err && /comment length\. Expected: (\d+)\. Found: (\d+)/i.exec(err.message)
      if (m && tries < 3) {
        tries++
        trim += Number(m[1]) - Number(m[2])
        return openTrimmed(file, trim, onOpen)
      }
      if (err || !zip) return reject(err)
      const entries = new Map<string, Entry>()
      zip.on('entry', (e: Entry) => {
        entries.set(e.fileName, e)
        zip.readEntry()
      })
      zip.on('end', () => resolve({ zip, entries }))
      zip.on('error', (e: Error) => {
        zip.close()
        reject(e)
      })
      zip.readEntry()
    }
    let tries = 0
    let trim = 0
    yauzl.open(file, { lazyEntries: true, autoClose: false }, onOpen)
  })
}

export async function privateBook(file: string) {
  const index = await openPrivateIndex(file)
  return { read: (name: string) => readFrom(index, name), close: () => closeIndex(Promise.resolve(index)) }
}

// 讀檔時把檔尾多出來的 trim 個位元組當作不存在
function openTrimmed(file: string, trim: number, cb: (err: Error | null, zip?: yauzl.ZipFile) => void) {
  let fd: number | undefined
  const closeFd = () => {
    if (fd === undefined) return
    const opened = fd
    fd = undefined
    closeSync(opened)
  }
  let size: number
  try {
    fd = openSync(file, 'r')
    size = fstatSync(fd).size - trim
  } catch (e) {
    try { closeFd() } catch (error) { console.warn('epub close warning', error) }
    return cb(e as Error)
  }
  class Trimmed extends yauzl.RandomAccessReader {
    _readStreamForRange(start: number, end: number) {
      return Readable.from((function* () {
        const b = Buffer.alloc(Math.max(0, end - start))
        const bytes = readSync(fd!, b, 0, b.length, start)
        yield b.subarray(0, bytes)
      })())
    }
    close(done: (err: Error | null) => void) {
      let error: Error | null = null
      try { closeFd() } catch (e) { error = e as Error }
      done(error)
    }
  }
  const reader = new Trimmed()
  reader.on('error', (error) => console.warn('epub close warning', error))
  const onOpen = (err: Error | null, zip?: yauzl.ZipFile) => {
    if (err) {
      // yauzl 開檔失敗不會交還 ZipFile，也不會替自訂 reader 釋放 fd。
      try { closeFd() } catch (error) { console.warn('epub close warning', error) }
    }
    cb(err, zip)
  }
  try {
    yauzl.fromRandomAccessReader(reader, size, { lazyEntries: true, autoClose: false }, onOpen)
  } catch (error) {
    onOpen(error as Error)
  }
}

export function forget(file: string) {
  const p = cache.get(file)
  cache.delete(file)
  return p ? closeIndex(p) : Promise.resolve()
}

export async function readEntry(file: string, name: string): Promise<Buffer | null> {
  return readFrom(await openIndex(file), name)
}

function readFrom({ zip, entries }: ZipIndex, name: string): Promise<Buffer | null> {
  const e = entries.get(name) ?? entries.get(decodeURIComponent(name))
  if (!e) return Promise.resolve(null)
  return new Promise((resolve, reject) => {
    zip.openReadStream(e, (err, s) => {
      if (err || !s) return reject(err)
      const chunks: Buffer[] = []
      s.on('data', (c: Buffer) => chunks.push(c))
      s.on('end', () => resolve(Buffer.concat(chunks)))
      s.on('error', (error) => {
        // yauzl 的解壓串流出錯不會自動釋放底層 reader 參照，必須主動銷毀才能關檔。
        s.destroy()
        reject(error)
      })
    })
  })
}

export async function listEntries(file: string) {
  const { entries } = await openIndex(file)
  return [...entries.values()].map((e) => ({ name: e.fileName, size: e.uncompressedSize }))
}

const xml = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: '', removeNSPrefix: true, textNodeName: '#text' })
const arr = <T>(v: T | T[] | undefined): T[] => (v === undefined ? [] : Array.isArray(v) ? v : [v])
const text = (v: unknown): string => {
  if (v == null) return ''
  if (typeof v === 'string' || typeof v === 'number') return String(v)
  if (Array.isArray(v)) return text(v[0])
  if (typeof v === 'object') return text((v as Record<string, unknown>)['#text'])
  return ''
}

type TocEntry = { title: string; subs?: { title: string; frag: string }[] }
export type Spine = { href: string } & TocEntry

// 同一檔案第一筆保留為章名，其後帶錨點的項目才是小節
function addTocEntry(toc: Map<string, TocEntry>, src: string, title: string, tocHref: string) {
  const hash = src.indexOf('#')
  const path = hash < 0 ? src : src.slice(0, hash)
  let frag = hash < 0 ? '' : src.slice(hash + 1)
  try {
    frag = decodeURIComponent(frag)
  } catch {
    // 編碼壞了就照原樣
  }
  const href = path ? posix.join(posix.dirname(tocHref), decodeURIComponent(path)) : tocHref
  const entry = toc.get(href)
  if (!entry) toc.set(href, { title })
  else if (frag) (entry.subs ??= []).push({ title, frag })
}

export function parseNavToc(navHtml: string, navHref: string): Map<string, TocEntry> {
  const toc = new Map<string, TocEntry>()
  const part = navHtml.match(/<nav[^>]*toc[^>]*>([\s\S]*?)<\/nav>/i)?.[1] ?? navHtml
  for (const m of part.matchAll(/<a\b[^>]*\bhref\s*=\s*(["'])(.*?)\1[^>]*>([\s\S]*?)<\/a>/gi)) {
    if (m[2]) addTocEntry(toc, m[2], decodeEntities(m[3].replace(/<[^>]+>/g, '')).trim(), navHref)
  }
  return toc
}

export function parseNcxToc(ncxHtml: string, ncxHref: string): Map<string, TocEntry> {
  const toc = new Map<string, TocEntry>()
  const doc = xml.parse(ncxHtml)
  const walk = (pts: unknown) => {
    for (const p of arr<Record<string, any>>(pts as any)) {
      const src = String(p.content?.src ?? '')
      if (src) addTocEntry(toc, src, text(p.navLabel?.text).trim(), ncxHref)
      walk(p.navPoint)
    }
  }
  walk(doc?.ncx?.navMap?.navPoint)
  return toc
}
export type BookMeta = {
  title: string
  author: string
  lang: string
  identifier: string
  cover: string | null
  spine: Spine[]
  opfDir: string
  dates: { value: string; event: string }[]
}

export async function readMeta(file: string): Promise<BookMeta> {
  const container = await readEntry(file, 'META-INF/container.xml')
  if (!container) throw new Error('no container.xml')
  const c = xml.parse(container.toString('utf8'))
  const opfPath: string = arr(c?.container?.rootfiles?.rootfile)[0]?.['full-path']
  const opfBuf = await readEntry(file, opfPath)
  if (!opfBuf) throw new Error('no opf')
  const opf = xml.parse(opfBuf.toString('utf8')).package
  const opfDir = posix.dirname(opfPath) === '.' ? '' : posix.dirname(opfPath)
  const md = opf.metadata ?? {}
  const items = new Map<string, { href: string; type: string; props: string }>()
  for (const it of arr<Record<string, string>>(opf.manifest?.item)) {
    items.set(it.id, { href: posix.join(opfDir, decodeURIComponent(it.href)), type: it['media-type'], props: it.properties ?? '' })
  }
  let cover: string | null = null
  for (const it of items.values()) if (it.props.includes('cover-image')) cover = it.href
  if (!cover) {
    const metaCover = arr<Record<string, string>>(md.meta).find((m) => m.name === 'cover')
    if (metaCover && items.get(metaCover.content)) cover = items.get(metaCover.content)!.href
  }
  if (!cover) for (const [id, it] of items) if (/cover/i.test(id) && it.type?.startsWith('image/')) cover = it.href
  const spine: Spine[] = []
  for (const ref of arr<Record<string, string>>(opf.spine?.itemref)) {
    const it = items.get(ref.idref)
    if (it && /html/.test(it.type)) spine.push({ href: it.href, title: '' })
  }
  // 目錄名稱：EPUB3 nav 或 EPUB2 ncx，對回 spine
  let toc = new Map<string, TocEntry>()
  const nav = [...items.values()].find((i) => i.props.includes('nav'))
  try {
    if (nav) {
      const html = (await readEntry(file, nav.href))?.toString('utf8') ?? ''
      toc = parseNavToc(html, nav.href)
    } else {
      const ncx = [...items.values()].find((i) => i.type === 'application/x-dtbncx+xml')
      if (ncx) {
        const buf = await readEntry(file, ncx.href)
        toc = parseNcxToc(buf?.toString('utf8') ?? '', ncx.href)
      }
    }
  } catch {
    // 目錄壞了就算了，章名留空
  }
  for (const s of spine) {
    const entry = toc.get(s.href)
    s.title = entry?.title ?? ''
    if (entry?.subs?.length) s.subs = entry.subs
  }
  const creator = arr(md.creator).map(text).filter(Boolean).join('、')
  const dates = arr<unknown>(md.date).map((d) => ({ value: text(d).trim(), event: typeof d === 'object' && d !== null ? String((d as Record<string, unknown>).event ?? '') : '' }))
  return {
    title: text(arr(md.title)[0]).trim(),
    author: creator,
    lang: text(arr(md.language)[0]).trim(),
    identifier: text(arr(md.identifier)[0]).trim(),
    cover,
    spine,
    opfDir,
    dates,
  }
}

const ENT: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' }
export function decodeEntities(s: string) {
  return s.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, e: string) => {
    if (e[0] === '#') return String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10))
    return ENT[e.toLowerCase()] ?? m
  })
}

// 書的內文：清掉 script、on* 屬性、javascript: 連結；資源網址改成伺服器網址；書內連結改成章節錨點
// 只在開頭標籤裡逐個屬性檢查：刪掉 on… 事件屬性、把 javascript: 連結改成 #。
// 標籤外的文字（例如程式碼裡的 on_delete=、onChange=）與屬性值裡的字一律不動
const OPEN_TAG = /<[a-z][^\s/>]*(?:"[^"]*"|'[^']*'|[^'">])*>/gi
const URL_ATTR = /^(href|src|xlink:href|action|formaction|poster)$/i
function cleanTag(tag: string) {
  const m = tag.match(/^<([a-z][^\s/>]*)([\s\S]*?)(\/?)>$/i)
  if (!m) return tag
  const attrs: string[] = []
  for (const a of m[2].matchAll(/([^\s"'<>\/=]+)(?:\s*=\s*("[^"]*"|'[^']*'|[^\s"'>]+))?/g)) {
    const [, name, val] = a
    if (/^on/i.test(name)) continue
    if (val && URL_ATTR.test(name) && /^["']?\s*javascript:/i.test(val)) attrs.push(`${name}="#"`)
    else attrs.push(val === undefined ? name : `${name}=${val}`)
  }
  return `<${m[1]}${attrs.map((x) => ' ' + x).join('')}${m[3] ? ' /' : ''}>`
}
export const cleanTags = (html: string) => html.replace(OPEN_TAG, cleanTag)

export function sanitizeDoc(html: string, docHref: string, fileUrl: (p: string) => string, chapterOf: (href: string) => number | null) {
  const body = html.match(/<body[^>]*>([\s\S]*)<\/body>/i)?.[1] ?? html
  const styles: string[] = []
  for (const m of html.matchAll(/<link[^>]+>/gi)) {
    if (!/stylesheet/i.test(m[0])) continue
    const href = m[0].match(/href="([^"]+)"/i)?.[1]
    if (href) styles.push(posix.join(posix.dirname(docHref), decodeURIComponent(href)))
  }
  const inline = [...html.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/gi)].map((m) => m[1])
  const bodyClass = html.match(/<body[^>]*class="([^"]*)"/i)?.[1] ?? ''
  let out = body
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<(iframe|object|embed|form)[\s\S]*?(<\/\1>|\/>)/gi, '')
    .replace(/<\/?(script|form|meta|base|iframe|object|embed)\b[^>]*>/gi, '')
  out = cleanTags(out)
  const dir = posix.dirname(docHref)
  out = out.replace(/(\s)(src|xlink:href|href|poster)="([^"]*)"/gi, (m, sp: string, attr: string, val: string) => {
    if (/^(https?:|mailto:|data:|#)/i.test(val)) {
      if (val.startsWith('#')) return `${sp}${attr}="#${anchorId(docHref, val.slice(1))}"`
      return m
    }
    const [p, frag] = val.split('#')
    const abs = posix.normalize(posix.join(dir, decodeURIComponent(p)))
    if (attr.toLowerCase() === 'href' && /\.x?html?$/i.test(abs)) {
      const ch = chapterOf(abs)
      if (ch == null) return `${sp}${attr}="#"`
      return `${sp}href="#${frag ? anchorId(abs, frag) : 'ch-' + ch}" data-ch="${ch}"`
    }
    return `${sp}${attr}="${fileUrl(abs)}"`
  })
  out = out.replace(/\sid="([^"]+)"/gi, (_m, id: string) => ` id="${anchorId(docHref, id)}"`)
  return { html: out, styles, inline, bodyClass }
}

export function anchorId(docHref: string, id: string) {
  // 保留各國文字：只換成底線的話，等長的中文錨點會撞名
  return 'a-' + Buffer.from(docHref).toString('base64url').slice(-10) + '-' + id.replace(/[^\p{L}\p{N}_-]/gu, '_')
}

// 「原書樣式」開關：書裡會跟閱讀器設定打架的宣告拆出來，只在 [data-bookstyle='on'] 時生效。
// :where() 讓特異度跟原本一樣，打開時書的層疊順序不變
export const BOOK_STYLE_GATE = ":where([data-bookstyle='on'])"
// 最外層（html／body／:root）只留這些：Tandem 有「照書本」選項的（字型、對齊、縮排）、排版必需的（直排、方向、斷字、翻頁孤行），
// 以及 CSS 變數（本身不改外觀，裡層規則會引用，例如沉浸式翻譯對照書）
const ROOT_KEEP = /^\s*(writing-mode|direction|text-orientation|unicode-bidi|text-combine-upright|font-family|text-align|text-align-last|text-indent|hyphens|word-break|line-break|font-variant-east-asian|orphans|widows|--[\w-]+|-(webkit|epub)-[a-z-]+)\s*:/i
// 裡層元素用固定單位寫死的字級、行高：會讓 Tandem 的字級設定失效
const FIXED_SIZE = /^\s*((font-size|line-height)\s*:\s*[\d.]+\s*(px|pt|pc|cm|mm|in)\b|font\s*:[^;]*\b[\d.]+\s*(px|pt|pc|cm|mm|in)\b)/i
// 用分號切宣告，但括號裡的分號（例如 data: 網址）不切
function splitDecls(body: string) {
  const out: string[] = []
  let depth = 0
  let start = 0
  for (let j = 0; j < body.length; j++) {
    const ch = body[j]
    if (ch === '(') depth++
    else if (ch === ')') depth = Math.max(0, depth - 1)
    else if (ch === ';' && depth === 0) {
      out.push(body.slice(start, j))
      start = j + 1
    }
  }
  out.push(body.slice(start))
  return out.filter((d) => d.trim())
}

// 書的樣式只管書：每個選擇器前面加範圍，html／body 換成範圍本身；@import 拿掉（由呼叫端展開）
export function scopeCss(css: string, scope: string, urlOf: (p: string) => string): string {
  css = css.replace(/\/\*[\s\S]*?\*\//g, '')
  // 舊版 EPUB 直排寫法，瀏覽器只認標準名稱
  css = css.replace(/-(epub|webkit)-writing-mode\s*:/gi, 'writing-mode:')
  css = css.replace(/url\(\s*(['"]?)([^'")]+)\1\s*\)/gi, (m, _q, u: string) => (/^(data:|https?:)/i.test(u) ? m : `url("${urlOf(u)}")`))
  let out = ''
  let i = 0
  const n = css.length
  const readBlock = (start: number) => {
    let depth = 0
    for (let j = start; j < n; j++) {
      if (css[j] === '{') depth++
      else if (css[j] === '}') {
        depth--
        if (depth === 0) return j
      }
    }
    return n - 1
  }
  while (i < n) {
    const open = css.indexOf('{', i)
    const semi = css.indexOf(';', i)
    if (open < 0) break
    let head = css.slice(i, open).trim()
    if (semi >= 0 && semi < open && head.startsWith('@')) {
      // @import / @charset / @namespace：略過
      i = semi + 1
      continue
    }
    head = css.slice(i, open).trim()
    const close = readBlock(open)
    const inner = css.slice(open + 1, close)
    if (head.startsWith('@media') || head.startsWith('@supports')) {
      out += `${head}{${scopeCss(inner, scope, (u) => u)}}`
    } else if (head.startsWith('@font-face') || head.startsWith('@keyframes') || head.startsWith('@page')) {
      if (!head.startsWith('@page')) out += `${head}{${inner}}`
    } else if (head.startsWith('@')) {
      // 其他 @ 規則不碰
    } else if (head) {
      const roots: string[] = []
      const others: string[] = []
      for (let s of head.split(',')) {
        s = s.trim()
        if (!s) continue
        if (/^(html|body|:root)\b/i.test(s)) roots.push(s.replace(/^(html\s*body|html|body|:root)/i, scope))
        else others.push(`${scope} ${s}`)
      }
      // 書常用固定寬高、絕對定位排版面，閱讀器自己管版面，拿掉會撐破欄寬的屬性
      const body = inner.replace(/(^|;)\s*(position\s*:\s*(fixed|absolute)|width\s*:\s*\d{3,}px|height\s*:\s*100v?h?)[^;]*/gi, '$1')
      const decls = splitDecls(body)
      const gated = (d: string, root: boolean) => FIXED_SIZE.test(d) || (root && !ROOT_KEEP.test(d))
      // 最外層和裡層要拆的宣告不同，分兩組輸出（同一條規則同時有兩種選擇器時）
      for (const [sels, root] of [[roots, true], [others, false]] as const) {
        if (!sels.length) continue
        const keep = decls.filter((d) => !gated(d, root))
        const gate = decls.filter((d) => gated(d, root))
        if (!gate.length) {
          out += `${sels.join(',')}{${body}}`
          continue
        }
        if (keep.length) out += `${sels.join(',')}{${keep.join(';')}}`
        out += `${sels.map((x) => `${BOOK_STYLE_GATE} ${x}`).join(',')}{${gate.join(';')}}`
      }
    }
    i = close + 1
  }
  return out
}

// 純文字（伺服器粗對齊與給 Claude 看用）：跳過註腳編號；雙語書只留指定語言段落
export function docText(html: string, opts: { only?: 'tgt' | 'src' } = {}) {
  let body = html.match(/<body[^>]*>([\s\S]*)<\/body>/i)?.[1] ?? html
  body = body.replace(/<(script|style)[\s\S]*?<\/\1>/gi, '')
  body = body.replace(/<a[^>]*(doc-noteref|noteref)[^>]*>[\s\S]*?<\/a>/gi, '')
  if (opts.only) {
    const parts: string[] = []
    // 直接找 class 帶 tgt／src 的元素；外層常包一層 div，不能先抓 div
    const re = new RegExp(`<(\\w+)\\b[^>]*\\bclass="[^"]*\\b${opts.only}\\b[^"]*"[^>]*>([\\s\\S]*?)<\\/\\1>`, 'gi')
    for (const m of body.matchAll(re)) parts.push(m[2])
    body = parts.join('\n')
  }
  return decodeEntities(body.replace(/<br\s*\/?>/gi, '\n').replace(/<\/(p|h[1-6]|li|div|blockquote|tr)>/gi, '\n').replace(/<[^>]+>/g, ''))
}
