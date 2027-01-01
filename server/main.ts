import { Hono } from 'hono'
import { accessEmail } from './access.ts'
import type { Context } from 'hono'
import { serve } from '@hono/node-server'
import { createReadStream, statSync, readFileSync, existsSync, mkdirSync, readdirSync, unlinkSync, writeFileSync } from 'node:fs'
import { Readable } from 'node:stream'
import { createHash, createHmac, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto'
import { extname, join, resolve, posix } from 'node:path'
import { loadConfig, canEditPairs } from './config.ts'
import { openDbs } from './db.ts'
import { runScan, scanState, finalPairs, ensureCueMap } from './scan.ts'
import { updateRatings } from './ratings.ts'
import { meaningSearch } from './meaning.ts'
import { textSearch } from './search.ts'
import { projectedMarks } from './marks.ts'
import { readEntry, sanitizeDoc, scopeCss, docText } from './epub.ts'
import { readMd, renderMd, imgFile, imageMap } from './md.ts'
import { parsePubDate, parseVtt, pubOf } from '../shared/text.ts'
import { deleteShare, latestItem, listShares, putShare, shareByCode, ShareError, shareFor, type Share } from './share.ts'
import { guestArticle, notFoundPage, s2t, shareImages } from './share-page.ts'
import { GUEST_CSP, ROBOTS, describe, epubChapter, firstImage, guardCss, guestBookHtml, guestItem, guestMarks, guestPage, mdChapter, previewChapter, safeBookPath, type GuestChapter } from './guest.ts'

const cfg = loadConfig()
const db = openDbs(cfg.dataDir)
const search = textSearch(db, cfg.dataDir, cfg.images)
const meaning = meaningSearch(db, cfg.dataDir, cfg.meaning, search.indexing)
type Env = { Variables: { user: string } }
const app = new Hono<Env>()

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.xhtml': 'application/xhtml+xml', '.htm': 'text/html', '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.avif': 'image/avif', '.woff': 'font/woff', '.woff2': 'font/woff2', '.ttf': 'font/ttf',
  '.otf': 'font/otf', '.m4a': 'audio/mp4', '.mp3': 'audio/mpeg', '.vtt': 'text/vtt; charset=utf-8', '.webmanifest': 'application/manifest+json',
  '.ico': 'image/x-icon',
}
const IMMUTABLE = 'public, max-age=31536000, immutable'

type Ver = { id: string; kind: string; path: string; source: string; sourceLabel: string; category: string | null; title: string; author: string; lang: string; identifier: string; cover: string | null; added: number; meta: string }
const getVer = (id: string) => db.catalog.prepare('select * from versions where id = ?').get(id) as Ver | undefined

// ---------- 是誰在用 ----------
// Tailscale 走一般埠：tailscale serve 會蓋上自己的 Tailscale-User-Login 標頭
// Cloudflare 走 cfPort：只相信 Access 帶來的信箱。兩條路分開，就不能從一條路假冒另一條路的身分
async function identity(c: Context<Env>): Promise<string | null> {
  const port = (c.env as any)?.incoming?.socket?.localPort
  const viaCf = cfg.cfPort != null && port === cfg.cfPort
  let login: string | null | undefined
  if (viaCf) {
    // 對外埠：沒設驗簽資料就一律拒絕，不退回去信標頭
    if (!cfg.accessTeam || !cfg.accessAud) return null
    login = await accessEmail(c.req.header('cf-access-jwt-assertion'), cfg.accessTeam, cfg.accessAud)
    if (!login) return null
  } else login = c.req.header('tailscale-user-login')
  if (!cfg.users) return cfg.defaultUser
  // 設了名單就一定要有登入名：沒帶身分的請求一律拒絕。
  // 注意：一般埠相信 Tailscale-User-Login 標頭，只能讓 tailscale serve 連；能直接連到這個埠的程式都能自稱任何人
  if (!login) return null
  return cfg.users[login.toLowerCase()] ?? null
}
app.use('/api/search/*', async (c, next) => {
  c.header('Cache-Control', 'private, no-store')
  await next()
})
// 只接受本站自己送出的修改請求：別的網站在你登入時偷送的請求一律擋下
app.use('/api/*', async (c, next) => {
  if (c.req.method !== 'GET' && c.req.method !== 'HEAD') {
    const site = c.req.header('sec-fetch-site')
    if (site && site !== 'same-origin' && site !== 'none') return c.json({ error: 'cross-site' }, 403)
    // 舊瀏覽器不送 Sec-Fetch-Site：改看 Origin 是不是本站
    const origin = c.req.header('origin')
    if (!site && origin) {
      let host = ''
      try { host = new URL(origin).host } catch { /* 壞掉的 Origin 當成別站 */ }
      // 反向代理改了 Host 時，原本的網址在 X-Forwarded-Host
      if (host !== c.req.header('host') && host !== c.req.header('x-forwarded-host')) return c.json({ error: 'cross-site' }, 403)
    }
  }
  await next()
})
// 書裡的檔案（圖片、字型、樣式）不准當網頁執行：惡意 EPUB 夾帶的 html／svg 跑不了程式
app.use('/api/*', async (c, next) => {
  await next()
  if (/^\/api\/(file|img|cover|source-cover)\//.test(c.req.path)) {
    c.header('X-Content-Type-Options', 'nosniff')
    c.header('Content-Security-Policy', "sandbox; default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; font-src 'self'")
  }
})
app.use('/api/*', async (c, next) => {
  const u = await identity(c)
  if (!u) return c.json({ error: 'forbidden', hint: '這個帳號還沒加進 tandem.yaml 的 users' }, 403)
  c.set('user', u)
  await next()
})

// ---------- 登入（選用：設了密碼才需要） ----------
// 通行證＝用伺服器自己的隨機鑰匙對密碼簽名：cookie 外流也推不回密碼；要讓所有裝置登出，刪掉 data/session.key 重開
function sessionKey() {
  const f = join(cfg.dataDir, 'session.key')
  if (!existsSync(f)) writeFileSync(f, randomBytes(32).toString('hex'), { mode: 0o600 })
  return readFileSync(f, 'utf8').trim()
}
const token = cfg.password ? createHmac('sha256', sessionKey()).update(cfg.password).digest('hex') : null
const digest = (s: string) => createHash('sha256').update(s).digest()
const same = (a: string, b: string) => timingSafeEqual(digest(a), digest(b))
app.use('/api/*', async (c, next) => {
  if (!token || c.req.path === '/api/login') return next()
  const cookie = c.req.header('cookie') ?? ''
  const got = cookie.split(/;\s*/).find((p) => p.startsWith('tandem='))?.slice(7)
  if (got && same(got, token)) return next()
  return c.json({ error: 'login' }, 401)
})
// 猜密碼限速：一分鐘內錯 10 次，之後這一分鐘都不收
let failures: number[] = []
app.post('/api/login', async (c) => {
  // 先讀完請求再算次數：檢查、比對、記錯之間沒有 await，同時送來的大量請求也逃不過上限
  const { password } = await c.req.json().catch(() => ({ password: '' }))
  const now = Date.now()
  failures = failures.filter((t) => now - t < 60_000)
  if (failures.length >= 10) return c.json({ ok: false, error: 'too many attempts, wait a minute' }, 429)
  if (!token || typeof password !== 'string' || !same(password, cfg.password!)) {
    failures.push(now)
    return c.json({ ok: false }, 403)
  }
  // 走 https 才加 Secure：區網 http 也能用密碼登入
  const https = c.req.header('x-forwarded-proto') === 'https' || new URL(c.req.url).protocol === 'https:'
  c.header('Set-Cookie', `tandem=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=31536000${https ? '; Secure' : ''}`)
  return c.json({ ok: true })
})

// ---------- 書目 ----------
function pairMaps() {
  const audioOf = new Map<string, string>()
  const textOf = new Map<string, string>()
  for (const p of finalPairs(db)) {
    audioOf.set(p.text, p.audio)
    textOf.set(p.audio, p.text)
  }
  return { audioOf, textOf }
}
function progressOf(user: string, id: string) {
  const r = db.user.prepare('select pos, at from progress where user = ? and id = ?').get(user, id) as { pos: string; at: number } | undefined
  return r ? { ...JSON.parse(r.pos), at: r.at } : null
}

// 書號：照入庫先後編號，編過就不變。換了檔案（指紋變了）的書沿用舊號
function catNos(list: { id: string; added: number }[]) {
  const have = new Map((db.user.prepare('select id, no from catno').all() as { id: string; no: number }[]).map((r) => [r.id, r.no]))
  const todo = list.filter((r) => !have.has(r.id)).sort((a, b) => (a.added ?? 0) - (b.added ?? 0) || (a.id < b.id ? -1 : 1))
  if (todo.length) {
    let next = Math.max(0, ...have.values()) + 1
    const live = new Set(list.map((r) => r.id))
    const ins = db.user.prepare('insert into catno (id, no) values (?, ?)')
    const move = db.user.prepare('update catno set id = ? where id = ?')
    const oldOf = db.user.prepare('select old from successors where new = ?')
    db.user.transaction(() => {
      for (const r of todo) {
        const old = (oldOf.all(r.id) as { old: string }[]).map((s) => s.old).find((o) => have.has(o) && !live.has(o))
        if (old) {
          move.run(r.id, old)
          have.set(r.id, have.get(old)!)
          have.delete(old)
        } else {
          ins.run(r.id, next)
          have.set(r.id, next++)
        }
      }
    })()
  }
  return have
}

// 書庫顯示的封面：自己的封面 → 配對有聲書的封面 → 來源標誌（依作者，再依分類）
function sourceCoverKey(r: Pick<Ver, 'author' | 'category'>) {
  for (const k of [r.author, r.category]) if (k && cfg.sourceCovers[k]) return k
  return null
}
function coverUrl(r: Ver, a: Ver | undefined) {
  if (r.cover) return `/api/cover/${r.id}`
  if (a?.cover) return `/api/cover/${a.id}`
  const k = sourceCoverKey(r)
  return k ? `/api/source-cover/${encodeURIComponent(k)}` : null
}

app.get('/api/library', (c) => {
  const { audioOf, textOf } = pairMaps()
  const rows = db.catalog.prepare('select id, kind, title, author, lang, sourceLabel, category, added, cover, meta from versions').all() as Ver[]
  const byId = new Map(rows.map((r) => [r.id, r]))
  const prog = new Map<string, { pos: any; at: number }>()
  for (const p of db.user.prepare('select id, pos, at from progress where user = ?').all(c.get('user')) as { id: string; pos: string; at: number }[]) prog.set(p.id, { pos: JSON.parse(p.pos), at: p.at })
  const ratings = new Map((db.catalog.prepare('select id, rating, count from ratings where count > 0').all() as { id: string; rating: number; count: number }[]).map((x) => [x.id, { value: x.rating, count: x.count }]))
  const items = []
  for (const r of rows) {
    if (r.kind === 'audio' && textOf.has(r.id)) continue
    const m = JSON.parse(r.meta)
    const aId = r.kind === 'audio' ? r.id : audioOf.get(r.id)
    const a = aId ? byId.get(aId) : undefined
    const am = a ? JSON.parse(a.meta) : null
    const p = prog.get(r.id)
    items.push({
      id: r.id, kind: r.kind, title: r.title, author: r.author, lang: r.lang, source: r.sourceLabel, category: r.category,
      added: r.added, cover: !!(r.cover || a?.cover), coverUrl: coverUrl(r, a), audio: a ? { id: a.id, duration: am.duration } : null,
      book: r.kind === 'epub' || (r.kind === 'audio' && m.kind === 'book'),
      bilingual: !!m.bilingual, imageBook: !!m.imageBook, chapters: m.chapters?.length ?? 1,
      progress: p ? { ch: p.pos.ch ?? 0, all: p.pos.all ?? null, at: p.at } : null, simplified: !!m.simplified,
      rating: ratings.get(r.id) ?? null, published: pubOf(r.kind, m, am),
      // 照發表日排序用的完整日期（書顯示只到年，排序照月日）
      // 文章沒有發表日（例如剪藏的推文）就用加入日，不然會沉到最底；書照舊排最後
      pubSort: (pubOf(r.kind, m, am, true) ?? (r.kind === 'md' ? parsePubDate(new Date(r.added).toISOString()) : null))?.date ?? null,
    })
  }
  const nos = catNos(items)
  for (const it of items as any[]) it.no = nos.get(it.id) ?? null
  return c.json({ items, scan: scanState, now: Date.now() })
})

// 給 AI 助手：最近 N 天加進書櫃的項目，只帶判斷要不要讀所需的欄位
app.get('/api/new', (c) => {
  const days = Number(c.req.query('days') ?? 2)
  if (!Number.isInteger(days) || days < 1 || days > 30) return c.json({ error: 'days must be 1-30' }, 400)
  const { audioOf, textOf } = pairMaps()
  const rows = db.catalog.prepare('select id, kind, title, author, sourceLabel, category, added, meta from versions where added >= ? order by added desc').all(Date.now() - days * 864e5) as Ver[]
  const opened = new Set((db.user.prepare('select id from progress where user = ?').all(c.get('user')) as { id: string }[]).map((r) => r.id))
  const items = []
  for (const r of rows) {
    if (r.kind === 'audio' && textOf.has(r.id)) continue
    const m = JSON.parse(r.meta)
    const aId = r.kind === 'audio' ? r.id : audioOf.get(r.id)
    const a = aId ? getVer(aId) : undefined
    items.push({
      id: r.id, kind: r.kind, title: r.title, author: r.author, source: r.sourceLabel, category: r.category,
      added: new Date(r.added).toISOString(), opened: opened.has(r.id),
      chars: r.kind === 'epub' ? m.chapters.reduce((n: number, ch: any) => n + (ch.chars ?? 0), 0) : (m.chars ?? null),
      audioSec: a ? Math.round(JSON.parse(a.meta).duration ?? 0) || null : null,
      summary: m.description ?? '',
    })
  }
  return c.json({ days, items })
})

app.get('/api/status', (c) => c.json({ scan: scanState, count: (db.catalog.prepare('select count(*) n from versions').get() as { n: number }).n }))
app.post('/api/rescan', (c) => {
  scanAll()
  return c.json({ ok: true })
})

function itemDetail(user: string, id: string) {
  const v = getVer(id)
  if (!v) return null
  const { audioOf, textOf } = pairMaps()
  if (v.kind === 'audio' && textOf.has(v.id)) return { redirect: textOf.get(v.id) }
  const m = JSON.parse(v.meta)
  const aId = v.kind === 'audio' ? v.id : audioOf.get(v.id)
  const a = aId ? getVer(aId) : undefined
  const published = pubOf(v.kind, m, a ? JSON.parse(a.meta) : null)
  let audio = null
  if (a) {
    const am = JSON.parse(a.meta)
    const st = statSync(a.path)
    const map = v.kind === 'audio' ? null : (db.catalog.prepare('select map, rate from cuemap where audio = ? and text = ?').get(a.id, v.id) as { map: string; rate: number } | undefined)
    audio = {
      id: a.id, title: a.title, duration: am.duration, cues: am.cues, lang: a.lang,
      url: `/api/audio/${a.id}${extname(a.path)}?v=${st.size}-${Math.floor(st.mtimeMs)}`,
      vtt: `/api/vtt/${a.id}`, cover: a.cover ? `/api/cover/${a.id}` : null,
      cueMap: map ? JSON.parse(map.map) : null, alignRate: map?.rate ?? null,
    }
  }
  const chapters = v.kind === 'epub' ? m.chapters.map((c: any) => ({ title: c.title, chars: c.chars, ...(c.subs ? { subs: c.subs } : {}) })) : [{ title: v.title, chars: 0, ...(v.kind === 'md' && m.subs ? { subs: m.subs } : {}) }]
  const lowAlign = audio && audio.alignRate !== null && audio.alignRate < 0.5
  const succ = db.user.prepare('select old from successors where new = ?').all(v.id) as { old: string }[]
  const settings = db.user.prepare('select json from settings where user = ? and id = ?').get(user, v.id) as { json: string } | undefined
  return {
    id: v.id, no: catNos([{ id: v.id, added: v.added }]).get(v.id) ?? null, kind: lowAlign ? 'audio' : v.kind, realKind: v.kind, title: v.title, author: v.author, lang: v.lang, source: v.sourceLabel, category: v.category,
    bilingual: !!m.bilingual, imageBook: !!m.imageBook, simplified: !!m.simplified, chapters, audio, cover: v.cover || a?.cover ? `/api/cover/${v.cover ? v.id : a!.id}` : null,
    description: m.description ?? (a ? JSON.parse(a.meta).description : ''), sourceUrl: m.sourceUrl ?? null,
    progress: progressOf(user, v.id) ?? succ.map((s) => progressOf(user, s.old)).find(Boolean) ?? null, movedFrom: succ.map((s) => s.old),
    settings: settings ? JSON.parse(settings.json) : {}, published,
  }
}
app.get('/api/item/:id', (c) => {
  const d = itemDetail(c.get('user'), c.req.param('id'))
  if (!d) return c.json({ error: 'not found' }, 404)
  return c.json(d)
})

// ---------- EPUB 內容 ----------
const SCOPE = '.bk'
// 改了 scopeCss 的輸出就加一，讓瀏覽器與離線快取換新樣式表（樣式表是永久快取）
const CSS_REV = 4
app.get('/api/doc/:id/:n', async (c) => {
  const v = getVer(c.req.param('id'))
  if (!v || v.kind !== 'epub') return c.json({ error: 'not found' }, 404)
  const m = JSON.parse(v.meta)
  const n = Number(c.req.param('n'))
  const ch = m.chapters[n]
  if (!ch) return c.json({ error: 'no chapter' }, 404)
  const buf = await readEntry(v.path, ch.href)
  const hrefs: string[] = m.chapters.map((x: any) => x.href)
  const doc = sanitizeDoc(buf?.toString('utf8') ?? '', ch.href, (p) => `/api/file/${v.id}/${encodePath(p)}`, (h) => {
    const i = hrefs.indexOf(h)
    return i < 0 ? null : i
  })
  const inline = doc.inline.map((css) => scopeCss(css, SCOPE, (u) => `/api/file/${v.id}/${encodePath(posix.join(posix.dirname(ch.href), u))}`)).join('\n')
  c.header('Cache-Control', 'public, max-age=86400')
  return c.json({ html: doc.html, styles: doc.styles.map((s) => `/api/css/${v.id}/${encodePath(s)}?r=${CSS_REV}`), inline, bodyClass: doc.bodyClass })
})
const encodePath = (p: string) => p.split('/').map(encodeURIComponent).join('/')
const safeDecode = (p: string) => { try { return decodeURIComponent(p) } catch { return null } }
// 書裡夾帶的程式檔一律當純文字送：就算被引用也不會執行
const bookMime = (p: string) => { const t = MIME[extname(p).toLowerCase()] ?? 'application/octet-stream'; return /javascript|html/.test(t) ? 'text/plain; charset=utf-8' : t }

app.get('/api/css/:id/*', async (c) => {
  const v = getVer(c.req.param('id'))
  if (!v) return c.text('', 404)
  const p = safeDecode(c.req.path.split('/').slice(4).join('/'))
  if (p === null) return c.text('', 400)
  const buf = await readEntry(v.path, p)
  if (!buf) return c.text('', 404)
  let css = buf.toString('utf8')
  // @import 必須在最前面，包進範圍會失效：先展開（只展開一層）
  const imports = [...css.matchAll(/@import\s+(?:url\()?['"]?([^'")]+)['"]?\)?[^;]*;/gi)]
  for (const im of imports) {
    const sub = await readEntry(v.path, posix.join(posix.dirname(p), im[1]))
    css = css.replace(im[0], sub ? sub.toString('utf8') : '')
  }
  const out = scopeCss(css, SCOPE, (u) => `/api/file/${v.id}/${encodePath(posix.normalize(posix.join(posix.dirname(p), u)))}`)
  c.header('Cache-Control', IMMUTABLE)
  return c.body(out, 200, { 'Content-Type': 'text/css; charset=utf-8' })
})

app.get('/api/file/:id/*', async (c) => {
  const v = getVer(c.req.param('id'))
  if (!v) return c.text('', 404)
  const p = safeDecode(c.req.path.split('/').slice(4).join('/'))
  if (p === null) return c.text('', 400)
  const buf = await readEntry(v.path, p)
  if (!buf) return c.text('', 404)
  c.header('Cache-Control', IMMUTABLE)
  return c.body(new Uint8Array(buf), 200, { 'Content-Type': bookMime(p) })
})

app.get('/api/md/:id', (c) => {
  const v = getVer(c.req.param('id'))
  if (!v || v.kind !== 'md') return c.json({ error: 'not found' }, 404)
  const doc = readMd(v.path)
  c.header('Cache-Control', 'public, max-age=3600')
  return c.json({ html: renderMd(doc.body, cfg.images) })
})

app.get('/api/img/:name', (c) => {
  const f = imgFile(cfg.images, c.req.param('name'))
  if (!f) return c.text('', 404)
  c.header('Cache-Control', IMMUTABLE)
  return c.body(new Uint8Array(readFileSync(f)), 200, { 'Content-Type': MIME[extname(f).toLowerCase()] ?? 'image/jpeg' })
})

app.get('/api/cover/:id', async (c) => {
  const v = getVer(c.req.param('id'))
  if (!v || !v.cover) return c.text('', 404)
  c.header('Cache-Control', 'public, max-age=604800')
  if (v.kind === 'epub') {
    const buf = await readEntry(v.path, v.cover)
    if (!buf) return c.text('', 404)
    return c.body(new Uint8Array(buf), 200, { 'Content-Type': MIME[extname(v.cover).toLowerCase()] ?? 'image/jpeg' })
  }
  if (!existsSync(v.cover)) return c.text('', 404)
  return c.body(new Uint8Array(readFileSync(v.cover)), 200, { 'Content-Type': MIME[extname(v.cover).toLowerCase()] ?? 'image/jpeg' })
})

app.get('/api/source-cover/:key', (c) => {
  const f = cfg.sourceCovers[c.req.param('key')]
  if (!f || !existsSync(f)) return c.text('', 404)
  c.header('Cache-Control', 'public, max-age=604800')
  return c.body(new Uint8Array(readFileSync(f)), 200, { 'Content-Type': MIME[extname(f).toLowerCase()] ?? 'image/jpeg' })
})

// ---------- 聲音 ----------
app.get('/api/vtt/:id', (c) => {
  const v = getVer(c.req.param('id'))
  if (!v || v.kind !== 'audio') return c.text('', 404)
  c.header('Cache-Control', 'public, max-age=86400')
  return c.body(readFileSync(JSON.parse(v.meta).vtt, 'utf8'), 200, { 'Content-Type': 'text/vtt; charset=utf-8' })
})

app.get('/api/audio/:file', (c) => {
  const id = c.req.param('file').replace(/\.\w+$/, '')
  const v = getVer(id)
  if (!v || v.kind !== 'audio') return c.text('', 404)
  return sendFile(c, v.path)
})

function sendFile(c: Context, path: string) {
  const size = statSync(path).size
  const type = MIME[extname(path).toLowerCase()] ?? 'application/octet-stream'
  const range = c.req.header('range')
  const headers: Record<string, string> = { 'Content-Type': type, 'Accept-Ranges': 'bytes', 'Cache-Control': IMMUTABLE }
  if (range) {
    const m = range.match(/bytes=(\d*)-(\d*)/)
    let start = m?.[1] ? Number(m[1]) : NaN
    let end = m?.[2] ? Number(m[2]) : size - 1
    if (isNaN(start)) {
      start = size - end
      end = size - 1
    }
    end = Math.min(end, size - 1)
    if (start > end || start >= size) return c.body(null, 416, { 'Content-Range': `bytes */${size}` })
    const stream = Readable.toWeb(createReadStream(path, { start, end })) as ReadableStream
    return c.body(stream, 206, { ...headers, 'Content-Range': `bytes ${start}-${end}/${size}`, 'Content-Length': String(end - start + 1) })
  }
  return c.body(Readable.toWeb(createReadStream(path)) as ReadableStream, 200, { ...headers, 'Content-Length': String(size) })
}

// ---------- 進度：舊的蓋不掉新的；每本留最近 10 筆 ----------
app.get('/api/progress/:id', (c) => c.json(progressOf(c.get('user'), c.req.param('id')) ?? {}))
app.put('/api/progress/:id', async (c) => saveProgress(c))
app.post('/api/progress/:id', async (c) => saveProgress(c))
async function saveProgress(c: Context<Env>) {
  const id = c.req.param('id')!
  const user = c.get('user')
  const body = await c.req.json().catch(() => null)
  if (!body || typeof body.at !== 'number') return c.json({ error: 'bad' }, 400)
  const cur = progressOf(user, id)
  if (cur && cur.at > body.at) return c.json(cur, 409)
  const { at, ...pos } = body
  db.user.prepare('insert or replace into progress (user, id, pos, at) values (?, ?, ?, ?)').run(user, id, JSON.stringify(pos), at)
  db.user.prepare('insert into progress_hist (user, id, pos, at) values (?, ?, ?, ?)').run(user, id, JSON.stringify(pos), at)
  db.user
    .prepare('delete from progress_hist where user = ? and id = ? and at not in (select at from progress_hist where user = ? and id = ? order by at desc limit 10)')
    .run(user, id, user, id)
  return c.json({ ok: true })
}
app.get('/api/progress/:id/history', (c) => {
  const rows = db.user.prepare('select pos, at from progress_hist where user = ? and id = ? order by at desc').all(c.get('user'), c.req.param('id')) as { pos: string; at: number }[]
  return c.json(rows.map((r) => ({ ...JSON.parse(r.pos), at: r.at })))
})

// ---------- 畫線與備註 ----------
app.get('/api/marks/:id', async (c) => {
  const item = c.req.param('id')
  if (!db.catalog.prepare('select id from versions where id = ?').get(item)) return c.json({ error: 'not found' }, 404)
  const s2t = c.req.query('s2t')
  return c.json(await projectedMarks(db, c.get('user'), { item, images: cfg.images, s2t: s2t === undefined ? undefined : s2t === '1' }))
})
app.post('/api/marks', async (c) => {
  const b = await c.req.json().catch(() => null)
  if (!b || typeof b !== 'object') return c.json({ error: 'bad json' }, 400)
  const id = b.id ?? randomUUID()
  const now = Date.now()
  const user = c.get('user')
  const own = db.user.prepare('select user from marks where id = ?').get(id) as { user: string } | undefined
  if (own && own.user !== user) return c.json({ error: 'forbidden' }, 403)
  if (own) db.user.prepare('update marks set note = ?, color = ?, updated = ?, deleted = 0 where id = ? and user = ?').run(b.note ?? null, b.color ?? 'line', now, id, user)
  else db.user.prepare(`insert into marks (id, user, item, ch, start, end, quote, note, color, created, updated) values (@id, @user, @item, @ch, @start, @end, @quote, @note, @color, @now, @now)`)
    .run({ id, user, item: b.item, ch: b.ch, start: b.start, end: b.end, quote: b.quote ?? '', note: b.note ?? null, color: b.color ?? 'line', now })
  return c.json({ id })
})
app.delete('/api/marks/:mid', (c) => {
  db.user.prepare('update marks set deleted = 1, updated = ? where id = ? and user = ?').run(Date.now(), c.req.param('mid'), c.get('user'))
  return c.json({ ok: true })
})
app.get('/api/marks', async (c) => {
  const limit = Number(c.req.query('limit') ?? 50)
  if (!Number.isInteger(limit) || limit < 1 || limit > 500) return c.json({ error: 'limit must be 1-500' }, 400)
  return c.json(await projectedMarks(db, c.get('user'), { limit, images: cfg.images }))
})

// ---------- 每本書的顯示設定 ----------
app.get('/api/settings/:id', (c) => {
  const r = db.user.prepare('select json from settings where user = ? and id = ?').get(c.get('user'), c.req.param('id')) as { json: string } | undefined
  return c.json(r ? JSON.parse(r.json) : {})
})
app.put('/api/settings/:id', async (c) => {
  const b = await c.req.json()
  db.user.prepare('insert or replace into settings (user, id, json) values (?, ?, ?)').run(c.get('user'), c.req.param('id'), JSON.stringify(b))
  return c.json({ ok: true })
})

// ---------- 配對頁 ----------
app.get('/api/pairs', (c) => {
  const manual = new Map<string, string | null>()
  for (const r of db.user.prepare('select audio, text from pairs').all() as { audio: string; text: string | null }[]) manual.set(r.audio, r.text)
  const auto = new Map<string, { text: string | null; how: string }>()
  for (const r of db.catalog.prepare('select audio, text, how from autopairs').all() as { audio: string; text: string | null; how: string }[]) auto.set(r.audio, r)
  const audios = db.catalog.prepare("select id, title, author, meta from versions where kind = 'audio' order by added desc").all() as Ver[]
  const brief = (id: string | null) => {
    if (!id) return null
    const v = getVer(id)
    return v ? { id: v.id, title: v.title, author: v.author, kind: v.kind, lang: v.lang, source: v.sourceLabel } : null
  }
  const rateOf = db.catalog.prepare('select rate from cuemap where audio = ? and text = ?')
  const out = audios.map((a) => {
    const am = JSON.parse(a.meta)
    const man = manual.has(a.id)
    const au = auto.get(a.id)
    const text = man ? manual.get(a.id)! : au?.text ?? null
    const pending = !man && au?.how.startsWith('pending:') ? au.how.slice(8).split(',').map(brief).filter(Boolean) : []
    const rate = text ? ((rateOf.get(a.id, text) as { rate: number } | undefined)?.rate ?? null) : null
    return { audio: { id: a.id, title: a.title, author: a.author, kind: am.kind, duration: am.duration }, text: brief(text), how: man ? (text ? 'manual' : 'unpaired') : au?.how?.startsWith('pending') ? 'pending' : au?.how ?? 'none', pending, rate }
  })
  return c.json(out)
})
app.get('/api/me', (c) => c.json({ user: c.get('user'), canEditPairs: canEditPairs(cfg, c.get('user')), publicBase: cfg.publicBase }))
app.post('/api/pairs', async (c) => {
  if (!canEditPairs(cfg, c.get('user'))) return c.json({ error: 'forbidden', hint: '配對只有 pairEditors 名單上的人能改' }, 403)
  const { audio, text } = await c.req.json()
  db.user.prepare('insert or replace into pairs (audio, text) values (?, ?)').run(audio, text ?? null)
  if (text) await ensureCueMap(db, audio, text)
  search.sync()
  return c.json({ ok: true })
})
app.delete('/api/pairs/:audio', (c) => {
  if (!canEditPairs(cfg, c.get('user'))) return c.json({ error: 'forbidden', hint: '配對只有 pairEditors 名單上的人能改' }, 403)
  db.user.prepare('delete from pairs where audio = ?').run(c.req.param('audio'))
  search.sync()
  return c.json({ ok: true })
})
app.get('/api/search/books', c => c.json(meaning.books()))
app.get('/api/search/raw/:id', async c => {
  const book = await meaning.raw(c.req.param('id'))
  return book ? c.json(book) : c.notFound()
})
app.get('/api/search/meaning', async c => {
  const result = await meaning.query(c.get('user'), c.req.query())
  return result ? c.json(result) : c.json({ error: 'invalid search' }, 400)
})
app.get('/api/search/text', async (c) => {
  const result = await search.query(c.get('user'), c.req.query())
  return result ? c.json(result) : c.json({ error: 'invalid search' }, 400)
})
app.get('/api/search', (c) => {
  const q = `%${(c.req.query('q') ?? '').trim()}%`
  const kind = c.req.query('kind')
  const rows = db.catalog.prepare(`select id, kind, title, author, lang, sourceLabel from versions where (title like ? or author like ?) ${kind ? 'and kind = ?' : "and kind != 'audio'"} order by added desc limit 30`)
    .all(...(kind ? [q, q, kind] : [q, q]))
  return c.json(rows)
})

// ---------- 給 Claude：正在讀什麼 ----------
async function chapterText(v: Ver, ch: number) {
  if (v.kind === 'md') return docText(renderMd(readMd(v.path).body, null))
  if (v.kind === 'audio') return parseVtt(readFileSync(JSON.parse(v.meta).vtt, 'utf8')).map((c) => c.text).join('\n')
  const m = JSON.parse(v.meta)
  const href = m.chapters[ch]?.href
  if (!href) return ''
  const buf = await readEntry(v.path, href)
  return buf ? docText(buf.toString('utf8')) : ''
}
app.get('/api/now', async (c) => {
  const n = Math.min(Number(c.req.query('recent') ?? 5), 20)
  const user = c.get('user')
  const rows = db.user.prepare('select id, pos, at from progress where user = ? order by at desc limit ?').all(user, n) as { id: string; pos: string; at: number }[]
  const recent = []
  for (const r of rows) {
    const v = getVer(r.id)
    if (!v) continue
    const pos = JSON.parse(r.pos)
    const m = JSON.parse(v.meta)
    recent.push({ id: v.id, title: v.title, author: v.author, kind: v.kind, source: v.sourceLabel, chapter: pos.ch ?? 0, chapterCount: v.kind === 'epub' ? m.chapters.length : 1, chapterNumber: (pos.ch ?? 0) + 1, posQuality: pos.ctx ? 'exact' : typeof pos.frac === 'number' && pos.frac >= 0.999 ? 'suspect' : 'estimated', chapterTitle: m.chapters?.[pos.ch ?? 0]?.title ?? '', sec: pos.sec ?? null, at: new Date(r.at).toISOString(), pos })
  }
  let context = ''
  if (recent[0]) {
    const v = getVer(recent[0].id)!
    const t = await chapterText(v, recent[0].chapter)
    const p = recent[0].pos
    let k = -1
    if (p.ctx) {
      recent[0].posQuality = 'estimated'
      const f = t.indexOf(String(p.ctx).slice(0, 12))
      if (f >= 0) {
        k = f
        recent[0].posQuality = 'exact'
      }
    }
    if (k < 0 && typeof p.frac === 'number') k = Math.floor(t.length * p.frac)
    k = Math.max(0, k)
    context = t.slice(Math.max(0, k - 800), k + 1500)
  }
  const marks = (await projectedMarks(db, user, { limit: 20, images: cfg.images })).map((r) => ({
    title: r.title, item: r.item, chapter: r.ch, quote: r.quote, note: r.note, unresolved: r.unresolved, at: new Date(r.updated).toISOString(),
  }))
  return c.json({ user, current: recent[0] ?? null, context, recent, marks, help: '用 /api/text/<id>?ch=<章> 取整章文字；/api/toc/<id> 取目錄；/api/new?days=<天數> 取最近新增；/api/marks/<id> 取某本的畫線與備註' })
})
app.get('/api/toc/:id', (c) => {
  const v = getVer(c.req.param('id'))
  if (!v) return c.json({ error: 'not found' }, 404)
  const chapters = v.kind === 'epub'
    ? JSON.parse(v.meta).chapters.map((ch: any, n: number) => ({ n, title: ch.title, chars: ch.chars }))
    : [{ n: 0, title: v.title, chars: 0 }]
  return c.json({ id: v.id, title: v.title, kind: v.kind, chapters })
})
app.get('/api/text/:id', async (c) => {
  const v = getVer(c.req.param('id'))
  if (!v) return c.text('not found', 404)
  return c.text(await chapterText(v, Number(c.req.query('ch') ?? 0)))
})

// ---------- 分享 ----------
// 管理 API 照原本的登入規則；沒設 publicBase 就當成沒有這個功能
app.use('/api/share/*', async (c, next) => cfg.publicBase ? next() : c.json({ error: 'not found' }, 404))
app.use('/api/shares', async (c, next) => cfg.publicBase ? next() : c.json({ error: 'not found' }, 404))
app.use('/api/shares/*', async (c, next) => cfg.publicBase ? next() : c.json({ error: 'not found' }, 404))
function shareView(s: Share, latest = latestItem(db, s.item)) {
  const ver = latest ? getVer(latest) : undefined
  return { code: s.code, item: latest, title: ver?.title ?? null, author: ver?.author || null, marks: s.marks, notes: s.notes, s2t: s.s2t, url: `${cfg.publicBase}/s/${s.code}`, created: s.created }
}
app.get('/api/share/:id', (c) => {
  const s = shareFor(db, c.get('user'), c.req.param('id'))
  return c.json(s ? shareView(s) : {})
})
app.put('/api/share/:id', async (c) => {
  const b = await c.req.json().catch(() => null)
  if (!b || typeof b !== 'object') return c.json({ error: 'bad json' }, 400)
  if ('code' in b && (typeof b.code !== 'string' || b.code === '')) return c.json({ error: 'bad code' }, 400)
  try {
    return c.json(shareView(putShare(db, c.get('user'), c.req.param('id'), {
      code: b.code, marks: Boolean(b.marks), notes: Boolean(b.notes), s2t: Boolean(b.s2t),
    })))
  } catch (e) {
    if (e instanceof ShareError && e.code === 'gone') return c.json({ error: 'gone' }, 409)
    if (e instanceof ShareError) return e.code === 'not-text' ? c.json({ error: 'not-text' }, 400) : c.json({ error: 'not found' }, 404)
    throw e
  }
})
app.delete('/api/shares/:code', (c) => c.json({ ok: deleteShare(db, c.get('user'), c.req.param('code')) }))
app.get('/api/shares', (c) => c.json(listShares(db, c.get('user')).map((s) => shareView(s, s.latest))))

// 免登入的只有 /s/ 底下的 GET：訪客頁、它的三個唯讀入口、本篇圖片、打包檔與兩個固定檔。
// /s/ 不在 /api/* 底下，不經過登入檢查，這是刻意的；訪客只拿得到分享出去的那一篇
const SHARE_HEADERS = {
  'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex, nofollow, noarchive', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer',
  'Content-Security-Policy': "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
}
const shareMissing = (c: Context) => c.body(notFoundPage(), 404, { ...SHARE_HEADERS, 'Content-Type': 'text/html; charset=utf-8' })
// 碼 → 最新版文章或電子書；碼不對、已關、不在書庫、沒有文字（純音檔）、書檔不見都回 null
function sharedArticle(code: string) {
  // 拿掉 publicBase＝分享功能整個關掉，之前建的網址也一起失效
  if (!cfg.publicBase) return null
  const s = shareByCode(db, code)
  const latest = s && latestItem(db, s.item)
  const v = latest ? getVer(latest) : undefined
  if (!s || !v || (v.kind !== 'md' && v.kind !== 'epub')) return null
  // 檔案在下次重掃前被刪掉或讀不到：當成不存在，不回 500
  try {
    if (v.kind === 'epub') return statSync(v.path).isFile() ? { s, v, doc: null } : null
    return { s, v, doc: readMd(v.path) }
  } catch { return null }
}
const dist = resolve(process.env.TANDEM_DIST ?? 'dist')
const guestJson = (c: Context, body: unknown) => c.body(JSON.stringify(body), 200, { ...SHARE_HEADERS, 'Content-Type': 'application/json; charset=utf-8' })
type Shared = NonNullable<ReturnType<typeof sharedArticle>>
// 訪客看到的內文：同一份 HTML 給內文、劃線位置、預覽，三者才對得上
function guestDoc(a: Shared) {
  const html = renderMd(a.doc!.body, cfg.images)
  const convert = a.s.s2t ? s2t : null
  return { html, convert, article: guestArticle(html, { code: a.s.code, domains: cfg.shareStripDomains, convert }) }
}
// 訪客 epub 的一章：跟 /api/doc 同一個 sanitizeDoc，只把網址換到這個分享底下；跳出書根的路徑不給網址。
// 字一個都沒動，劃線位置跟登入版一樣。讀檔、解析出錯就丟例外，呼叫端回 404
const DROP_URL = '\u0001drop'
// 書裡寫的相對網址 → 書內路徑；/ 開頭（含 //）或帶協定的，在接路徑之前就丟掉，不包成 /s/<碼>/file/...
const bookRef = (dir: string, u: string) => /^\s*(\/|\\|[a-z][a-z0-9+.-]*:)/i.test(u) ? null : posix.normalize(posix.join(dir, u))
async function guestChapterDoc(a: Shared, n: number) {
  const m = JSON.parse(a.v.meta)
  const ch = m.chapters?.[n]
  if (!ch) return null
  const buf = await readEntry(a.v.path, ch.href)
  if (!buf) return null
  const base = `/s/${a.s.code}`
  const file = (p: string) => safeBookPath(p) ? `${base}/file/${encodePath(p)}` : DROP_URL
  const hrefs: string[] = m.chapters.map((x: any) => x.href)
  const doc = sanitizeDoc(buf.toString('utf8'), ch.href, file, (h) => { const i = hrefs.indexOf(h); return i < 0 ? null : i })
  const html = guestBookHtml(doc.html.replace(new RegExp(`\\s[^\\s"'<>/=]+="${DROP_URL}"`, 'g'), ''), a.s.code)
  const ref = (u: string) => { const p = bookRef(posix.dirname(ch.href), u); return p === null ? DROP_URL : file(p) }
  const inline = guardCss(doc.inline.map((css) => scopeCss(css, SCOPE, ref)).join('\n'), a.s.code)
  // 樣式表：sanitizeDoc 已經把 href 接成書內路徑，看不出原本是不是 / 開頭；再照它的讀法讀一次原始 href，絕對網址的丟掉
  const absolute = new Set<string>()
  for (const l of buf.toString('utf8').matchAll(/<link[^>]+>/gi)) {
    const href = l[0].match(/href="([^"]+)"/i)?.[1]
    if (href && /stylesheet/i.test(l[0]) && /^\s*(\/|\\|[a-z][a-z0-9+.-]*:)/i.test(href)) {
      try { absolute.add(posix.join(posix.dirname(ch.href), decodeURIComponent(href))) } catch { /* sanitizeDoc 已經會拋錯 */ }
    }
  }
  const styles = doc.styles.filter((p) => !absolute.has(p) && safeBookPath(posix.normalize(p))).map((p) => `${base}/css/${encodePath(posix.normalize(p))}?r=${CSS_REV}`)
  return { html, styles, inline, bodyClass: doc.bodyClass }
}
// 訪客 epub 的錯誤一律回同一個 404：壞編碼、書檔毀損、讀檔拋錯都不准 500
const guestSafe = (f: (c: Context, a: Shared) => Promise<Response> | Response) => async (c: Context) => {
  const a = sharedArticle(c.req.param('code') ?? '')
  if (!a) return shareMissing(c)
  try { return await f(c, a) } catch { return shareMissing(c) }
}
// /s/<碼>/<種類>/ 之後的書內路徑：照原始網址取，壞編碼回 null
const bookPathOf = (c: Context) => {
  const raw = new URL(c.req.url).pathname.split('/').slice(4).join('/')
  try { return posix.normalize(decodeURIComponent(raw)) } catch { return null }
}
// 書裡的檔案（含封面）不准當網頁執行：svg 這類鎖進沙盒，比照 /api/file
const BOOK_FILE_HEADERS = { ...SHARE_HEADERS, 'Content-Security-Policy': "sandbox; default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; font-src 'self'" }
const COVER_OG = /\.(png|jpe?g|webp)$/i
// 打包檔與兩個固定檔：只送 dist 裡真的存在的檔，絕不退回送 index.html
const fixedFile = (name: string, type: string) => (c: Context) => {
  if (!cfg.publicBase) return shareMissing(c)
  const f = join(dist, name)
  return existsSync(f) ? c.body(new Uint8Array(readFileSync(f)), 200, { ...SHARE_HEADERS, 'Content-Type': type }) : shareMissing(c)
}
app.get('/s/favicon.svg', fixedFile('favicon.svg', 'image/svg+xml'))
app.get('/s/og.png', fixedFile('og.png', 'image/png'))
app.get('/s/assets/*', (c) => {
  if (!cfg.publicBase) return shareMissing(c)
  // 看原始網址：只准一層、只准安全字元；編碼過的 ..、反斜線、空字元都進不來
  const name = new URL(c.req.url).pathname.match(/^\/s\/assets\/([A-Za-z0-9][A-Za-z0-9._-]*)$/)?.[1]
  if (!name || name.includes('..')) return shareMissing(c)
  const f = join(dist, 'assets', name)
  if (!existsSync(f) || !statSync(f).isFile()) return shareMissing(c)
  return c.body(new Uint8Array(readFileSync(f)), 200, { ...SHARE_HEADERS, 'Content-Type': MIME[extname(f).toLowerCase()] ?? 'application/octet-stream' })
})
app.get('/s/:code', guestSafe(async (c, a) => {
  const index = join(dist, 'index.html')
  if (!existsSync(index)) return c.body('並讀還沒建置', 503, { ...SHARE_HEADERS, 'Content-Type': 'text/plain; charset=utf-8' })
  const convert = a.s.s2t ? s2t : null
  const title = convert ? convert(a.v.title) : a.v.title
  const author = a.v.author ? (convert ? convert(a.v.author) : a.v.author) : ''
  let description = '', image: string | null = null
  if (a.v.kind === 'epub') {
    const m = JSON.parse(a.v.meta)
    const n = previewChapter((m.chapters ?? []).map((x: any) => ({ chars: Number(x.chars) || 0 })))
    if (n !== null) {
      // 那章讀不到、解析不了或取不出描述：描述留空，頁面照開（書檔不見已在 sharedArticle 擋成 404）
      try {
        const d = await guestChapterDoc(a, n)
        description = d ? describe(d.html, { title, domains: cfg.shareStripDomains, convert, headings: false }) : ''
      } catch { description = '' }
    }
    if (a.v.cover && COVER_OG.test(a.v.cover)) image = `/s/${a.s.code}/cover`
  } else {
    const { html, article } = guestDoc(a)
    const allowed = shareImages(html), localized = Object.values(imageMap(cfg.images))
    description = describe(article.html, { title, domains: cfg.shareStripDomains, convert })
    image = firstImage(article.html, a.s.code, (n) => allowed.has(n) && localized.includes(n))
  }
  const page = guestPage(readFileSync(index, 'utf8'), {
    code: a.s.code, publicBase: cfg.publicBase!, title, author, description, image,
    locale: a.v.lang === 'en' ? 'en_US' : !a.s.s2t && JSON.parse(a.v.meta).simplified ? 'zh_CN' : 'zh_TW',
  })
  return c.body(page, 200, { ...SHARE_HEADERS, 'Content-Security-Policy': GUEST_CSP, 'Content-Type': 'text/html; charset=utf-8' })
}))
// 分享的作品配了有聲文章時，日期要跟書櫃一樣以音檔為準
function guestPub(v: Ver) {
  const aId = pairMaps().audioOf.get(v.id)
  const a = aId ? getVer(aId) : undefined
  return pubOf(v.kind, JSON.parse(v.meta), a ? JSON.parse(a.meta) : null)
}
app.get('/s/:code/item', guestSafe((c, a) => guestJson(c, { ...guestItem(a.v, a.s), published: guestPub(a.v) })))
app.get('/s/:code/md', guestSafe((c, a) => a.v.kind === 'md' ? guestJson(c, { html: guestDoc(a).article.html }) : shareMissing(c)))
app.get('/s/:code/doc/:n', guestSafe(async (c, a) => {
  const n = c.req.param('n') ?? ''
  if (a.v.kind !== 'epub' || !/^\d+$/.test(n)) return shareMissing(c)
  const d = await guestChapterDoc(a, Number(n))
  return d ? guestJson(c, d) : shareMissing(c)
}))
app.get('/s/:code/css/*', guestSafe(async (c, a) => {
  const p = bookPathOf(c)
  if (a.v.kind !== 'epub' || p === null || !safeBookPath(p)) return shareMissing(c)
  const buf = await readEntry(a.v.path, p)
  if (!buf) return shareMissing(c)
  let css = buf.toString('utf8')
  // @import 必須在最前面，包進範圍會失效：先展開（只展開一層），比照 /api/css
  for (const im of [...css.matchAll(/@import\s+(?:url\()?['"]?([^'")]+)['"]?\)?[^;]*;/gi)]) {
    const sp = bookRef(posix.dirname(p), im[1])
    const sub = sp !== null && safeBookPath(sp) ? await readEntry(a.v.path, sp) : null
    css = css.replace(im[0], sub ? sub.toString('utf8') : '')
  }
  const file = (u: string) => { const q = bookRef(posix.dirname(p), u); return q !== null && safeBookPath(q) ? `/s/${a.s.code}/file/${encodePath(q)}` : DROP_URL }
  return c.body(guardCss(scopeCss(css, SCOPE, file), a.s.code), 200, { ...SHARE_HEADERS, 'Content-Type': 'text/css; charset=utf-8' })
}))
app.get('/s/:code/file/*', guestSafe(async (c, a) => {
  const p = bookPathOf(c)
  if (a.v.kind !== 'epub' || p === null || !safeBookPath(p)) return shareMissing(c)
  const buf = await readEntry(a.v.path, p)
  return buf ? c.body(new Uint8Array(buf), 200, { ...BOOK_FILE_HEADERS, 'Content-Type': bookMime(p) }) : shareMissing(c)
}))
app.get('/s/:code/cover', guestSafe(async (c, a) => {
  if (a.v.kind !== 'epub' || !a.v.cover) return shareMissing(c)
  const buf = await readEntry(a.v.path, a.v.cover)
  return buf ? c.body(new Uint8Array(buf), 200, { ...BOOK_FILE_HEADERS, 'Content-Type': bookMime(a.v.cover) }) : shareMissing(c)
}))
app.get('/s/:code/marks', guestSafe(async (c, a) => {
  if (!a.s.marks) return guestJson(c, [])
  const convert = a.s.s2t ? s2t : null
  const rows = await projectedMarks(db, a.s.user, { item: a.v.id, images: cfg.images, s2t: a.s.s2t })
  const chapters = new Map<number, GuestChapter>()
  if (a.v.kind === 'md') chapters.set(0, mdChapter(guestDoc(a).article, convert))
  else {
    // 只讀有劃線的那幾章；某章讀不到或解析失敗只跳過那章
    for (const n of new Set(rows.filter((r) => !r.unresolved).map((r) => r.ch))) {
      try {
        const d = await guestChapterDoc(a, n)
        if (d) chapters.set(n, epubChapter(d.html, convert))
      } catch { /* 跳過這章 */ }
    }
  }
  return guestJson(c, guestMarks(rows, chapters, { marks: a.s.marks, notes: a.s.notes, convert }))
}))
app.get('/s/:code/img/:name', guestSafe((c, a) => {
  const name = c.req.param('name') ?? ''
  // 只准本篇本文裡實際出現、而且是 renderMd 從遠端圖換成本機檔的那些（map.json 登記過的）
  if (a.v.kind !== 'md' || !shareImages(renderMd(a.doc!.body, cfg.images)).has(name) || !Object.values(imageMap(cfg.images)).includes(name)) return shareMissing(c)
  const f = imgFile(cfg.images, name)
  if (!f) return shareMissing(c)
  return c.body(new Uint8Array(readFileSync(f)), 200, { ...SHARE_HEADERS, 'Content-Type': MIME[extname(f).toLowerCase()] ?? 'image/jpeg' })
}))
app.get('/s', (c) => shareMissing(c))
app.get('/s/*', (c) => shareMissing(c))
app.all('/s', (c) => c.body(null, 405, { ...SHARE_HEADERS, Allow: 'GET, HEAD' }))
app.all('/s/*', (c) => c.body(null, 405, { ...SHARE_HEADERS, Allow: 'GET, HEAD' }))
app.get('/robots.txt', (c) => c.body(ROBOTS, 200, { 'Content-Type': 'text/plain; charset=utf-8' }))

// ---------- 前端 ----------
app.get('*', (c) => {
  let p = safeDecode(c.req.path)
  if (p === null || p.includes('..')) return c.text('', 400)
  if (p === '/') p = '/index.html'
  let f = join(dist, p)
  if (!existsSync(f) || statSync(f).isDirectory()) f = join(dist, 'index.html')
  if (!existsSync(f)) return c.text('前端還沒建置（npm run build）', 503)
  const ext = extname(f)
  const cache = p.startsWith('/assets/') ? IMMUTABLE : 'no-cache'
  const headers: Record<string, string> = { 'Content-Type': MIME[ext] ?? 'application/octet-stream', 'Cache-Control': cache }
  // 書的內容是別人寫的 HTML：只准跑本站自己的程式，書裡夾帶的程式碼就算漏網也跑不起來
  if (ext === '.html') headers['Content-Security-Policy'] = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https:; media-src 'self' blob:; font-src 'self' data:; connect-src 'self'; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'"
  return c.body(new Uint8Array(readFileSync(f)), 200, headers)
})

serve({ fetch: app.fetch, port: cfg.port, hostname: cfg.host }, (i) => console.log(`tandem listening on http://${cfg.host}:${i.port}`))
if (cfg.cfPort) serve({ fetch: app.fetch, port: cfg.cfPort, hostname: cfg.host }, (i) => console.log(`tandem (cloudflare) listening on http://${cfg.host}:${i.port}`))

// 開機先掃一次，之後每天固定時間掃
// 每天把個人資料（進度、畫線、配對）備份一份，留最近 14 份
async function backupUser() {
  if (!cfg.backupDir) return
  try {
    mkdirSync(cfg.backupDir, { recursive: true })
    const day = new Date().toLocaleDateString('sv-SE') // 用 TZ 環境變數的時區
    await db.user.backup(join(cfg.backupDir, `user-${day}.db`))
    const old = readdirSync(cfg.backupDir).filter((f) => /^user-\d{4}-\d{2}-\d{2}\.db$/.test(f)).sort().slice(0, -14)
    for (const f of old) unlinkSync(join(cfg.backupDir, f))
    console.log(`備份完成 user-${day}.db`)
  } catch (e) {
    console.error('備份失敗', e)
  }
}
// 掃完書再補評分（評分要等新書進了書目才查得到）
function scanAll() {
  void runScan(cfg, db, search.stop).then(ok => {
    if (ok) search.sync()
    return updateRatings(db, cfg.hardcoverToken)
  })
}
setTimeout(scanAll, 500)
setInterval(() => {
  const d = new Date()
  if (d.getHours() === cfg.scanHour && d.getMinutes() === 0 && !scanState.running) {
    scanAll()
    backupUser()
  }
}, 60_000)
