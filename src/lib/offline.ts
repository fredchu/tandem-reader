// 「存到手機」：把一本書用到的每個網址都存進快取，離線時由 service worker 拿出來
import { native, versionedVtt, type Inventory } from '../reader/native'
import { prepareShell } from './update'
import { getJson, HttpError, LoginNeeded } from './api'
import { prefs } from './prefs.svelte'

export const marksUrl = (id: string, s2t: boolean) => `/api/marks/${id}?s2t=${s2t ? 1 : 0}`

export const CACHE = 'tandem-books-v1'
const KEY = 'tandem:offline'

export type Saved = { id: string; title: string; bytes: number; at: number; audio: boolean
  requiresAudio?: boolean; audioId?: string; audioUrl?: string; textDone?: boolean; resources?: string[]
}
type Item = {
  id: string
  title: string
  realKind: string
  simplified: boolean
  settings: { s2t?: boolean }
  chapters: unknown[]
  cover: string | null
  audio: { id: string; url: string; vtt: string; cover: string | null } | null
}

function records(): Record<string, Saved> {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? '{}')
  } catch {
    return {}
  }
}
function setSaved(v: Record<string, Saved>) {
  localStorage.setItem(KEY, JSON.stringify(v))
  dispatchEvent(new Event('tandem:offline'))
}
const snapshot = (id: string) => `/api/item/${id}?saved=1`
const library = '/api/library'
let inventory: Inventory = { ready: false, list: [], removed: [] }
const openedVersions = new Map<string, string | undefined>()
const removing = new Set<string>()
const cleaning = new Set<string>()
export const clearing = (id: string) => removing.has(id) || inventory.removed.includes(id)
export const changed = (id: string, url?: string) => {
  const saved = records()[id]
  const entry = inventory.list.find(e => e.bookId === id)
  return !!native && !!saved &&
    (saved.audioUrl !== url || (!!entry && entry.audioUrl !== saved.audioUrl))
}

export function savedList() {
  const list = records()
  if (native) for (const [id, s] of Object.entries(list)) {
    const audio = inventory.list.find(e => e.bookId === id && e.audioUrl === s.audioUrl && e.state === 'done')
    if (clearing(id) || !s.textDone || (s.requiresAudio && !audio)) delete list[id]
    else if (audio) {
      s.bytes += audio.bytes
      s.audio = true
    }
  }
  return list
}
// 原生正在下載（含系統自動重試）這一版音檔時回進度 0–1，其他情況回 null。
export function audioProgress(id: string, url?: string) {
  const entry = native ? inventory.list.find(e => e.bookId === id && e.audioUrl === url) : undefined
  return entry && (entry.state === 'queued' || entry.state === 'downloading') ? entry.frac : null
}
// 清單列出可離線開啟的快照；閱讀頁另外判斷目前這一版是否已存。
export function isSaved(id: string) {
  const saved = savedList()[id]
  return !!saved && (!native || !openedVersions.has(id) || openedVersions.get(id) === saved.audioUrl)
}

export async function receiveSaved(value: Inventory) {
  if (!native || !value.ready) return
  inventory = value
  for (const id of removing) {
    if (value.removed.includes(id) || value.list.some(e => e.bookId === id)) continue
    // 下載失敗、原生索引沒有這本，可能只收到空清單，沒有 removed 通知。
    if (records()[id]) await clearItem(id)
    removing.delete(id)
  }
  dispatchEvent(new Event('tandem:offline'))
  for (const id of value.removed) {
    if (cleaning.has(id)) continue
    cleaning.add(id)
    running.get(id)?.abort()
    try {
      await clearItem(id)
      native.send({ cmd: 'ackRemoved', bookIds: [id] })
    } finally { cleaning.delete(id) }
  }
}

// 只有回應自己的快取標頭能判斷這次請求；其他並行請求會改寫 conn.cached。
export async function openNativeItem<T extends Item>(id: string) {
  const url = `/api/item/${id}`
  const r = await fetch(url).catch(() => null)
  if (r?.status === 401) throw new LoginNeeded()
  if (r && !r.ok && r.status < 500) throw new HttpError(r.status, url)
  const cached = !r?.ok || r.headers.has('x-tandem-cache')
  const copy = cached && await (await caches.open(CACHE)).match(snapshot(id))
  if (!copy && !r?.ok) throw new TypeError('連不到伺服器')
  const item: T = await (copy || r!).json()
  if (item.audio) item.audio.vtt = versionedVtt(item.audio)
  openedVersions.set(id, item.audio?.url)
  return { item, cached }
}

// 修改成功就更新同一份離線清單，避免斷網重開時已刪除的畫線又出現。
export async function cacheMarks(id: string, marks: unknown[], s2t: boolean) {
  try {
    const url = marksUrl(id, s2t), legacy = `/api/marks/${id}`
    for (const name of await caches.keys()) {
      const cache = await caches.open(name)
      if (await cache.match(url) || await cache.match(legacy) || await cache.match(`/api/item/${id}`)) {
        await cache.put(url, new Response(JSON.stringify(marks), { headers: { 'Content-Type': 'application/json' } }))
        await cache.delete(legacy)
      }
    }
  } catch { /* 手機空間不足不影響伺服器已存好的畫線 */ }
}

const running = new Map<string, AbortController>()
export const isSaving = (id: string) => running.has(id)

// 把一本書用到的網址全抓進指定的快取；音檔很大，可以不抓
async function download(id: string, into: string, withAudio: boolean, onProgress: (done: number, total: number) => void) {
  if (running.has(id)) return null
  const ctl = new AbortController()
  running.set(id, ctl)
  try {
    void navigator.storage?.persist?.()
    const cache = await caches.open(into)
    const item = native ? (await openNativeItem<Item>(id)).item : await getJson<Item>(`/api/item/${id}`)
    if (native && into === CACHE) {
      if (clearing(id)) throw new Error(deleting)
      if (changed(id, item.audio?.url)) throw new Error(newer)
    }
    const urls = new Set<string>([`/api/item/${id}`, marksUrl(id, item.settings.s2t ?? (prefs.s2t && item.simplified))])
    if (item.cover) urls.add(item.cover)
    if (item.audio) {
      urls.add(item.audio.vtt)
      if (item.audio.cover) urls.add(item.audio.cover)
    }
    // 章節內容要先抓下來，才知道裡面用到哪些圖片和樣式
    const docs: string[] = []
    if (item.realKind === 'epub') for (let i = 0; i < item.chapters.length; i++) docs.push(`/api/doc/${id}/${i}`)
    if (item.realKind === 'md') docs.push(`/api/md/${id}`)
    let done = 0
    const total = () => docs.length + urls.size + (withAudio && item.audio ? 1 : 0)
    const put = async (u: string) => {
      if (ctl.signal.aborted) throw new Error('取消')
      const r = await fetch(u, { signal: ctl.signal })
      if (!r.ok) throw new Error(`${r.status} ${u}`)
      const len = Number(r.headers.get('content-length') ?? 0)
      await cache.put(u, r)
      done++
      onProgress(done, total())
      return len
    }
    let bytes = 0
    await pool(docs, 4, async (u) => {
      const r = await fetch(u, { signal: ctl.signal })
      if (!r.ok) throw new Error(`${r.status} ${u}`)
      const body = await r.clone().json()
      for (const s of body.styles ?? []) urls.add(s)
      for (const m of String(body.html).matchAll(/(?:src|href|xlink:href|poster)="(\/api\/(?:file|img)\/[^"]+)"/g)) urls.add(m[1].replace(/&amp;/g, '&'))
      await cache.put(u, r)
      done++
      onProgress(done, total())
    })
    // 樣式表裡也會引用圖片和字型
    for (const s of [...urls].filter((u) => u.startsWith('/api/css/'))) {
      const css = await (await fetch(s, { signal: ctl.signal })).text()
      for (const m of css.matchAll(/url\("(\/api\/file\/[^"]+)"\)/g)) urls.add(m[1])
    }
    await pool([...urls], 4, async (u) => {
      bytes += await put(u)
    })
    if (withAudio && item.audio) bytes += await put(item.audio.url)
    const resources = [...docs, ...urls]
    if (withAudio && item.audio) resources.push(item.audio.url)
    if (native && into === CACHE) {
      if (clearing(id) || ctl.signal.aborted) throw new Error(deleting)
      await cache.put(snapshot(id), new Response(JSON.stringify(item)))
      resources.push(snapshot(id))
    }
    return { item, resources, title: item.title, bytes, audio: withAudio && !!item.audio }
  } finally {
    running.delete(id)
  }
}

const recentJobs = new Map<string, Promise<void>>()
export const unavailable = '離線還不能用，請連線再開一次'
export const newer = '有新版，請刪掉再重存'
export const deleting = '正在清除，請稍等'

async function fill(cache: Cache, url: string) {
  const r = await fetch(url)
  if (!r.ok || r.headers.get('content-type')?.includes('text/html')) throw new Error(unavailable)
  await cache.put(url, r)
}

export async function offlineReady(id: string) {
  const resources = records()[id]?.resources
  if (!navigator.serviceWorker?.controller || !resources) return false
  const shell = await caches.open('tandem-shell-v2')
  const index = await shell.match('/index.html')
  if (!index) return false
  const assets = [...(await index.text()).matchAll(/(?:src|href)=["']\.?(\/assets\/[^"']+\.(?:js|css)(?:\?[^"']*)?)["']/g)]
  if (!assets.some(m => /\.js(\?|$)/.test(m[1]))) return false
  for (const [, url] of assets) if (!await shell.match(url)) return false
  const cache = await caches.open(CACHE)
  for (const url of [library, ...resources]) if (!await cache.match(url)) return false
  return true
}

export async function saveItem(id: string, onProgress: (done: number, total: number) => void) {
  if (native) await recentJobs.get(id)
  if (clearing(id)) throw new Error(deleting)
  const cache = await caches.open(CACHE)
  await fill(cache, library).catch(() => {})
  const r = await download(id, CACHE, !native, onProgress)
  if (!r) return
  const { item, ...data } = r
  const audio = item.audio
  const list = records()
  list[id] = { id, ...data, at: Date.now(), ...(native && {
    requiresAudio: !!audio, audioId: audio?.id, audioUrl: audio?.url, textDone: true,
  }) }
  setSaved(list)
  if (native && audio) native.send({
    cmd: 'download', bookId: id, audioId: audio.id, audioUrl: audio.url,
    vttUrl: audio.vtt, coverUrl: item.cover ?? audio.cover, title: item.title,
  })
  if (!await offlineReady(id)) {
    await prepareShell()
    for (const url of [library, ...r.resources]) {
      if (!await cache.match(url) && url !== snapshot(id)) await fill(cache, url).catch(() => {})
    }
    if (!await offlineReady(id)) throw new Error(unavailable)
  }
}

// 「最近看過」：連線時點開的文章或書，自動把內文存進手機（不含音檔），只留最近 10 本，離線時也打得開
const RECENT = 'tandem-recent-v1'
const RECENT_KEY = 'tandem:recent'
const MAX_RECENT = 10

export function recentList(): Record<string, Saved> {
  try {
    return JSON.parse(localStorage.getItem(RECENT_KEY) ?? '{}')
  } catch {
    return {}
  }
}
function setRecent(v: Record<string, Saved>) {
  localStorage.setItem(RECENT_KEY, JSON.stringify(v))
  dispatchEvent(new Event('tandem:offline'))
}

export function keepRecent(id: string) {
  if (!native) return storeRecent(id)
  const job = recentJobs.get(id) ?? storeRecent(id).finally(() => recentJobs.delete(id))
  recentJobs.set(id, job)
  return job
}

async function storeRecent(id: string) {
  if (isSaved(id)) return
  if (!recentList()[id]) {
    const r = await download(id, RECENT, false, () => {}).catch(() => null)
    if (!r) return
    const list = recentList()
    list[id] = { id, title: r.title, bytes: r.bytes, audio: false, at: Date.now(),
      ...(native && { resources: r.resources }) }
    setRecent(list)
  }
  const list = recentList()
  if (list[id]) list[id].at = Date.now()
  const old = Object.values(list).sort((a, b) => b.at - a.at).slice(MAX_RECENT)
  for (const o of old) {
    await removeFrom(o.id, RECENT)
    delete list[o.id]
  }
  setRecent(list)
}

export function cancelSave(id: string) {
  running.get(id)?.abort()
  native?.send({ cmd: 'cancel', bookId: id })
}

export async function removeItem(id: string) {
  if (native && records()[id]?.requiresAudio) {
    if (clearing(id)) return
    if (!inventory.ready || inventory.list.some(e => e.bookId === id)) {
      removing.add(id)
      native.send({ cmd: 'remove', bookId: id })
      dispatchEvent(new Event('tandem:offline'))
      return
    }
  }
  await clearItem(id)
}

async function clearItem(id: string) {
  await removeFrom(id, CACHE)
  if (native && recentList()[id]) {
    await removeFrom(id, RECENT)
    const recent = recentList()
    delete recent[id]
    setRecent(recent)
  }
  const list = records()
  delete list[id]
  setSaved(list)
}

async function removeFrom(id: string, name: string) {
  const cache = await caches.open(name)
  const entries = name === CACHE ? records() : recentList()
  if (native && (name === CACHE || entries[id]?.resources)) {
    const saved = entries[id]
    const other = new Set(Object.values(entries).filter(s => s.id !== id).flatMap(s => s.resources ?? []))
    for (const url of saved?.resources ?? []) if (!other.has(url)) await cache.delete(url)
    if (name === CACHE) await cache.delete(snapshot(id))
    return
  }
  const keys = await cache.keys()
  const mine = keys.filter((k) => {
    const p = new URL(k.url).pathname
    return p.includes(`/${id}`) || p.startsWith(`/api/item/${id}`)
  })
  // 音檔網址是有聲書自己的指紋，要從書目資訊找出來
  const meta = await cache.match(`/api/item/${id}`)
  if (meta) {
    const it = (await meta.json()) as Item
    if (it.audio) for (const u of [it.audio.url, it.audio.vtt, it.audio.cover]) if (u) await cache.delete(u)
  }
  for (const k of mine) await cache.delete(k)
}

async function pool<T>(items: T[], n: number, fn: (x: T) => Promise<void>) {
  let i = 0
  const workers = Array.from({ length: Math.min(n, items.length) }, async () => {
    while (i < items.length) await fn(items[i++])
  })
  await Promise.all(workers)
}

export async function storageInfo() {
  const est = await navigator.storage?.estimate?.()
  const persisted = await navigator.storage?.persisted?.()
  const audioBytes = inventory.list.reduce((sum, e) => sum + e.bytes, 0)
  return { usage: (est?.usage ?? 0) + audioBytes, quota: est?.quota ?? 0, persisted: !!persisted }
}
