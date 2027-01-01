import { createHash } from 'node:crypto'
import { createReadStream, readdirSync, statSync, existsSync, readFileSync } from 'node:fs'
import { join, relative, basename, extname, dirname, resolve, sep } from 'node:path'
import type { Config, Source } from './config.ts'
import type { Dbs } from './db.ts'
import { readMeta, readEntry, docText, forget, anchorId, prepareForScan } from './epub.ts'
import { readMd, mdTitle, renderMd, addHeadingIds } from './md.ts'
import { parseVtt, titleKey, cjkRatio, coarseAlign, norm, cleanTitle, isSimplified, parsePubDate, pickPubDate, type PubDate } from '../shared/text.ts'

export type ScanState = { running: boolean; startedAt: number; done: number; total: number; lastFinished: number; error: string | null; step: string }
export const scanState: ScanState = { running: false, startedAt: 0, done: 0, total: 0, lastFinished: 0, error: null, step: '' }

const SKIP = /^(00 索引|索引|README)\.md$/i
// 版本列 meta 結構的版號：改了就讓舊列重讀一次（3＝加發表日期，音檔也納入）
const META_V = 3
const pubFields = (p: PubDate | null) => (p ? { published: p.date, publishedPrec: p.prec } : {})

function walk(dir: string, exts: string[], out: string[] = []) {
  let names: string[] = []
  try {
    names = readdirSync(dir)
  } catch {
    return out
  }
  for (const n of names) {
    if (n.startsWith('.') || n === '@eaDir' || n === '#recycle') continue
    const p = join(dir, n)
    let st
    try {
      st = statSync(p)
    } catch {
      continue
    }
    if (st.isDirectory()) walk(p, exts, out)
    else if (exts.includes(extname(n).toLowerCase())) out.push(p)
  }
  return out
}

function sha256(path: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const h = createHash('sha256')
    createReadStream(path)
      .on('data', (c) => h.update(c))
      .on('end', () => resolve(h.digest('hex')))
      .on('error', reject)
  })
}

// 指紋＝整個檔案的 SHA-256；大小與修改時間沒變就不重算。
// 已知限制：同大小且 mtime 未變的覆寫可能偵測不到；SMB 的 ctime 尚無可靠量測，不能拿來保證換檔判定。
async function fingerprint(db: Dbs, path: string) {
  const st = statSync(path)
  const row = db.catalog.prepare('select size, mtime, hash from files where path = ?').get(path) as { size: number; mtime: number; hash: string } | undefined
  if (row && row.size === st.size && row.mtime === Math.floor(st.mtimeMs)) return row.hash
  const hash = await sha256(path)
  db.catalog.prepare('insert or replace into files (path, size, mtime, hash) values (?, ?, ?, ?)').run(path, st.size, Math.floor(st.mtimeMs), hash)
  return hash
}
const vid = (hash: string) => hash.slice(0, 16)

type VersionRow = {
  id: string; kind: string; path: string; source: string; sourceLabel: string; category: string | null
  title: string; author: string; lang: string; identifier: string; cover: string | null; added: number; meta: string
}

async function scanEpub(file: string, src: Source, id: string): Promise<VersionRow> {
  const m = await readMeta(file)
  let textLen = 0
  let bilingual = false
  let images = 0
  const chapters: { href: string; title: string; chars: number; subs?: { title: string; id: string }[] }[] = []
  let sample = ''
  for (const s of m.spine) {
    const buf = await readEntry(file, s.href)
    const html = buf?.toString('utf8') ?? ''
    if (!bilingual && /class="[^"]*\btgt-zh\b/.test(html)) bilingual = true
    images += (html.match(/<(img|image)\b/gi) ?? []).length
    const t = norm(docText(html))
    if (sample.length < 6000) sample += t.slice(0, 2000)
    textLen += t.length
    // href 原樣存入章節，與內文 API 傳給 sanitizeDoc 的 ch.href 一致
    chapters.push({ href: s.href, title: s.title, chars: t.length,
      ...(s.subs?.length ? { subs: s.subs.map(({ title, frag }) => ({ title, id: anchorId(s.href, frag) })) } : {}),
    })
  }
  const imageBook = textLen < 2000 && images > 20
  const zhChars = /^zh/i.test(m.lang)
  return {
    id, kind: 'epub', path: file, source: src.path, sourceLabel: src.label ?? '書', category: null,
    title: m.title || basename(file, '.epub'), author: m.author, lang: bilingual ? 'bi' : zhChars ? 'zh' : (m.lang || 'en'),
    identifier: m.identifier, cover: m.cover, added: Math.floor(statSync(file).mtimeMs),
    meta: JSON.stringify({ tocV: META_V, chapters, opfDir: m.opfDir, bilingual, imageBook, textLen, rawLang: m.lang, simplified: isSimplified(sample), ...pubFields(pickPubDate(m.dates)) }),
  }
}

function scanMd(file: string, src: Source, id: string): VersionRow {
  const doc = readMd(file)
  const rel = relative(src.path, file)
  const parts = rel.split('/')
  const top = parts.length > 1 ? parts[0] : (src.label ?? '文章')
  const cat = typeof doc.fm.category === 'string' ? doc.fm.category : parts.length > 2 ? parts[1] : null
  const author = Array.isArray(doc.fm.author) ? doc.fm.author.map((a) => String(a).replace(/\[\[|\]\]/g, '')).join('、') : String(doc.fm.author ?? '').replace(/\[\[|\]\]/g, '')
  const published = doc.fm.published_at ?? doc.fm.published ?? doc.fm.created
  const added = published ? Date.parse(String(published).replace(' ', 'T') + (String(published).length <= 10 ? 'T00:00:00+08:00' : ':00+08:00')) || statSync(file).mtimeMs : statSync(file).mtimeMs
  const title = mdTitle(doc, file)
  const { subs } = addHeadingIds(renderMd(doc.body, null))
  return {
    id, kind: 'md', path: file, source: src.path, sourceLabel: top, category: cat,
    title, author, lang: cjkRatio(doc.body.slice(0, 3000)) > 0.3 ? 'zh' : 'en', identifier: String(doc.fm.source ?? ''),
    cover: null, added: Math.floor(added), meta: JSON.stringify({ tocV: META_V, ...pubFields(parsePubDate(doc.fm.published_at ?? doc.fm.published)), ...(subs.length ? { subs } : {}), description: doc.fm.description ?? '', chars: doc.fm.char_count ?? null, sourceUrl: doc.fm.source ?? null, simplified: isSimplified(doc.body.slice(0, 6000)) }),
  }
}

function scanAudio(audio: string, vtt: string, src: Source, id: string): VersionRow {
  const base = audio.slice(0, -extname(audio).length)
  let side: Record<string, any> = {}
  if (existsSync(base + '.json')) {
    try {
      side = JSON.parse(readFileSync(base + '.json', 'utf8'))
    } catch {
      side = {}
    }
  }
  const cues = parseVtt(readFileSync(vtt, 'utf8'))
  const sample = cues.slice(0, 60).map((c) => c.text).join('')
  const duration = Number(side.duration_sec) || (cues.length ? cues[cues.length - 1].end : 0)
  let cover: string | null = null
  // 說明檔指定的封面只能在音檔同一個資料夾以內
  const sideCover = side.cover && resolve(dirname(audio), String(side.cover))
  const okCover = sideCover && sideCover.startsWith(resolve(dirname(audio)) + sep) ? sideCover : null
  for (const c of [okCover, base + '.jpg', base + '.png']) if (c && existsSync(c)) { cover = c; break }
  const kind = (src.type === 'audio' ? src.kind : undefined) ?? (duration > 3 * 3600 ? 'book' : 'article')
  return {
    id, kind: 'audio', path: audio, source: src.path, sourceLabel: src.label ?? (kind === 'book' ? '有聲書' : '有聲文章'), category: kind,
    title: cleanTitle(String(side.title ?? basename(base))), author: String(side.author ?? ''), lang: cjkRatio(sample) > 0.5 ? 'zh' : 'en',
    identifier: '', cover, added: Date.parse(side.pubdate_iso ?? '') || Math.floor(statSync(audio).mtimeMs),
    // 有聲書的上架日是我們自己發佈 podcast 的日子，不是出版日，所以只收有聲文章的
    meta: JSON.stringify({ tocV: META_V, vtt, duration, cues: cues.length, description: side.description ?? '', kind, sourceRef: side.source ?? null, rawTitle: side.title ?? null, ...(kind === 'article' ? pubFields(parsePubDate(side.pubdate_iso)) : {}) }),
  }
}

export async function runScan(cfg: Config, db: Dbs, stopSync?: () => Promise<void>) {
  if (scanState.running) return false
  Object.assign(scanState, { running: true, startedAt: Date.now(), done: 0, total: 0, error: null, step: '列出檔案' })
  try {
    // 必須早於 walk/stat 與指紋快取判斷；開著 EPUB 時，SMB 連檔案大小都可能仍是舊的。
    scanState.step = '等待書檔快取更新'
    if (stopSync) await stopSync()
    await prepareForScan()
    const jobs: { src: Source; file: string; vtt?: string }[] = []
    for (const src of cfg.sources) {
      if (!existsSync(src.path)) throw new Error(`來源資料夾不存在（NAS 連不上？）：${src.path}`)
      if (src.type === 'epub') for (const f of walk(src.path, ['.epub'])) jobs.push({ src, file: f })
      if (src.type === 'md') for (const f of walk(src.path, ['.md'])) if (!SKIP.test(basename(f))) jobs.push({ src, file: f })
      if (src.type === 'audio') {
        for (const f of walk(src.path, ['.m4a', '.mp3'])) {
          const vtt = f.slice(0, -extname(f).length) + '.vtt'
          if (existsSync(vtt)) jobs.push({ src, file: f, vtt })
        }
      }
    }
    scanState.total = jobs.length
    scanState.step = '讀取書目'
    const seen = new Set<string>()
    const oldByPath = new Map<string, string>()
    for (const r of db.catalog.prepare('select id, path from versions').all() as { id: string; path: string }[]) oldByPath.set(r.path, r.id)
    const upsert = db.catalog.prepare(`insert or replace into versions (id, kind, path, source, sourceLabel, category, title, author, lang, identifier, cover, added, meta)
      values (@id, @kind, @path, @source, @sourceLabel, @category, @title, @author, @lang, @identifier, @cover, @added, @meta)`)
    const exists = db.catalog.prepare('select path, meta from versions where id = ?')
    for (const j of jobs) {
      let readEpub = false
      try {
        const hash = await fingerprint(db, j.vtt ?? j.file)
        // 音檔的網址版本另外帶音檔自己的大小與修改時間（見規劃第九之八節）
        const id = vid(hash)
        const prev = exists.get(id) as { path: string; meta: string } | undefined
        if (!prev || prev.path !== j.file || JSON.parse(prev.meta).tocV !== META_V) {
          let row: VersionRow
          if (j.src.type === 'epub') {
            readEpub = true
            row = await scanEpub(j.file, j.src, id)
          } else if (j.src.type === 'md') row = scanMd(j.file, j.src, id)
          else row = scanAudio(j.file, j.vtt!, j.src, id)
          upsert.run(row)
        }
        seen.add(id)
        // 後繼規則：同一路徑指紋變了＝新版
        const old = oldByPath.get(j.file)
        if (old && old !== id) {
          db.user.prepare('delete from successors where old = ?').run(id)
          db.user.prepare('insert or replace into successors (old, new) values (?, ?)').run(old, id)
        }
      } catch (e) {
        // 掃描失敗只代表這次讀不到，不代表書被移除；壞檔的指紋也不能阻礙下次重試。
        for (const r of db.catalog.prepare('select id from versions where path = ?').all(j.file) as { id: string }[]) seen.add(r.id)
        db.catalog.prepare('delete from files where path = ?').run(j.vtt ?? j.file)
        console.warn('scan fail', j.file, (e as Error).message)
      } finally {
        if (readEpub) await forget(j.file)
      }
      scanState.done++
    }
    const del = db.catalog.prepare('delete from versions where id = ?')
    for (const r of db.catalog.prepare('select id from versions').all() as { id: string }[]) if (!seen.has(r.id)) del.run(r.id)
    scanState.step = '配對有聲書'
    await pairAll(db)
    scanState.lastFinished = Date.now()
    return true
  } catch (e) {
    scanState.error = (e as Error).message
    console.error('scan error', e)
    return false
  } finally {
    scanState.running = false
    scanState.step = ''
  }
}

type V = { id: string; kind: string; path: string; title: string; lang: string; category: string | null; meta: string }

// 配對順序：手動 ＞ 說明檔 ＞ 標題相同 ＞ 同名 ＞ 內容比對；候選超過一個不自動配
export async function pairAll(db: Dbs) {
  const all = db.catalog.prepare('select id, kind, path, title, lang, category, meta from versions').all() as V[]
  const audios = all.filter((v) => v.kind === 'audio')
  const texts = all.filter((v) => v.kind !== 'audio')
  const byKey = new Map<string, V[]>()
  for (const t of texts) {
    const k = titleKey(t.title)
    if (!k) continue
    byKey.set(k, [...(byKey.get(k) ?? []), t])
  }
  const byBase = new Map<string, V[]>()
  for (const t of texts) {
    const k = norm(basename(t.path).replace(/\.(epub|md)$/i, '').replace(/_bilingual$/i, ''))
    byBase.set(k, [...(byBase.get(k) ?? []), t])
  }
  const prefer = (a: V, cands: V[]) => {
    if (cands.length === 1) return cands[0]
    // 優先選裡面有「有聲書那種語言」段落的那本
    const good = cands.filter((c) => c.lang === 'bi' || c.lang === a.lang)
    return good.length === 1 ? good[0] : null
  }
  db.catalog.prepare('delete from autopairs').run()
  const ins = db.catalog.prepare('insert or replace into autopairs (audio, text, how, score) values (?, ?, ?, ?)')
  const unpairedBooks: V[] = []
  for (const a of audios) {
    const am = JSON.parse(a.meta)
    let hit: V | null = null
    let how = ''
    let pending: string[] = []
    if (am.sourceRef?.sha256) {
      hit = texts.find((t) => t.id === String(am.sourceRef.sha256).slice(0, 16)) ?? null
      how = 'sidecar'
    }
    if (!hit) {
      const c = byKey.get(titleKey(a.title)) ?? []
      if (c.length) {
        hit = prefer(a, c)
        how = 'title'
        if (!hit) pending = c.map((x) => x.id)
      }
    }
    if (!hit && !pending.length) {
      const c = byBase.get(norm(basename(a.path).replace(/\.\w+$/, ''))) ?? []
      if (c.length) {
        hit = prefer(a, c)
        how = 'name'
        if (!hit) pending = c.map((x) => x.id)
      }
    }
    if (hit) ins.run(a.id, hit.id, how, 1)
    else if (pending.length) ins.run(a.id, null, 'pending:' + pending.join(','), 0)
    else if (am.kind === 'book') unpairedBooks.push(a)
  }
  // 內容比對：只對還沒配上的有聲書，拿三段文字去每本書裡找
  scanState.step = '內容比對'
  const probeGet = db.catalog.prepare('select hit from probes where audio = ? and text = ?')
  const probeSet = db.catalog.prepare('insert or replace into probes (audio, text, hit) values (?, ?, ?)')
  const epubs = texts.filter((t) => t.kind === 'epub')
  const jobs = unpairedBooks.flatMap((a) => {
    const cues = readAudioCues(a.meta)
    if (!cues) return []
    const probes = [0.3, 0.5, 0.7].map((f) => norm(cues[Math.floor(cues.length * f)]?.text ?? '')).filter((p) => p.length >= 14)
    return [{ a, probes, hits: [] as V[] }]
  })
  // 每本書只讀一次、一章一章比，比完就丟（整本串成一條字串，大書會把記憶體吃光）
  for (const e of epubs) {
    const need: typeof jobs = []
    for (const j of jobs) {
      if (j.a.lang === 'zh' && !(e.lang === 'zh' || e.lang === 'bi')) continue
      const hit = (probeGet.get(j.a.id, e.id) as { hit: number } | undefined)?.hit
      if (hit === undefined) need.push(j)
      else if (hit) j.hits.push(e)
    }
    if (!need.length) continue
    const em = JSON.parse(e.meta)
    const found = new Map(need.map((j) => [j, new Set<string>()]))
    const tail = { all: '', tgt: '' }
    for (const ch of em.chapters ?? []) {
      const buf = await readEntry(e.path, ch.href).catch(() => null)
      if (!buf) continue
      const html = buf.toString('utf8')
      const text = { all: '', tgt: '' }
      for (const j of need) {
        const mode = em.bilingual && j.a.lang === 'zh' ? 'tgt' : 'all'
        if (!text[mode]) text[mode] = tail[mode] + norm(docText(html, mode === 'tgt' ? { only: 'tgt' } : {}))
        for (const p of j.probes) if (text[mode].includes(p)) found.get(j)!.add(p)
      }
      for (const m of ['all', 'tgt'] as const) if (text[m]) tail[m] = text[m].slice(-200)
    }
    forget(e.path)
    for (const j of need) {
      const hit = found.get(j)!.size >= 2 ? 1 : 0
      probeSet.run(j.a.id, e.id, hit)
      if (hit) j.hits.push(e)
    }
  }
  for (const { a, hits } of jobs) {
    const pick = prefer(a, hits)
    if (pick) ins.run(a.id, pick.id, 'content', 1)
    else if (hits.length) ins.run(a.id, null, 'pending:' + hits.map((x) => x.id).join(','), 0)
  }
  // 粗對齊：每組配對算一次
  scanState.step = '粗對齊'
  for (const { audio, text } of finalPairs(db)) await ensureCueMap(db, audio, text)
}

export function finalPairs(db: Dbs) {
  const manual = new Map<string, string | null>()
  for (const r of db.user.prepare('select audio, text from pairs').all() as { audio: string; text: string | null }[]) manual.set(r.audio, r.text)
  const out: { audio: string; text: string; how: string }[] = []
  for (const r of db.catalog.prepare('select audio, text, how from autopairs').all() as { audio: string; text: string | null; how: string }[]) {
    if (manual.has(r.audio)) continue
    if (r.text) out.push({ audio: r.audio, text: r.text, how: r.how })
  }
  for (const [audio, text] of manual) if (text) out.push({ audio, text, how: 'manual' })
  return out
}

function readAudioCues(meta: string) {
  try {
    return parseVtt(readFileSync(JSON.parse(meta).vtt, 'utf8'))
  } catch (error) {
    // 保留的舊版本仍可能暫時讀不到字幕，不能阻斷其他書的配對與對齊。
    console.warn('audio cues unavailable', (error as Error).message)
    return null
  }
}

export async function ensureCueMap(db: Dbs, audio: string, text: string) {
  const have = db.catalog.prepare('select 1 from cuemap where audio = ? and text = ?').get(audio, text)
  if (have) return
  const a = db.catalog.prepare('select meta, lang from versions where id = ?').get(audio) as { meta: string; lang: string } | undefined
  const t = db.catalog.prepare('select kind, path, meta from versions where id = ?').get(text) as { kind: string; path: string; meta: string } | undefined
  if (!a || !t) return
  const cues = readAudioCues(a.meta)
  if (!cues) return
  let chapters: string[] = []
  if (t.kind === 'epub') {
    const tm = JSON.parse(t.meta)
    for (const ch of tm.chapters) {
      const buf = await readEntry(t.path, ch.href).catch(() => null)
      chapters.push(buf ? docText(buf.toString('utf8'), tm.bilingual && a.lang === 'zh' ? { only: 'tgt' } : {}) : '')
    }
    forget(t.path)
  } else {
    chapters = [readMd(t.path).body]
  }
  const { ranges, rate } = coarseAlign(cues, chapters)
  db.catalog.prepare('insert or replace into cuemap (audio, text, map, rate) values (?, ?, ?, ?)').run(audio, text, JSON.stringify(ranges), rate)
}
