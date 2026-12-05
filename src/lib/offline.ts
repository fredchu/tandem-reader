// 「存到手機」：把一本書用到的每個網址都存進快取，離線時由 service worker 拿出來
import { getJson } from './api'

export const CACHE = 'tandem-books-v1'
const KEY = 'tandem:offline'

export type Saved = { id: string; title: string; bytes: number; at: number; audio: boolean }
type Item = {
  id: string
  title: string
  realKind: string
  chapters: unknown[]
  cover: string | null
  audio: { url: string; vtt: string; cover: string | null } | null
}

export function savedList(): Record<string, Saved> {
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
export const isSaved = (id: string) => !!savedList()[id]

const running = new Map<string, AbortController>()
export const isSaving = (id: string) => running.has(id)

export async function saveItem(id: string, onProgress: (done: number, total: number) => void) {
  if (running.has(id)) return
  const ctl = new AbortController()
  running.set(id, ctl)
  try {
    void navigator.storage?.persist?.()
    const cache = await caches.open(CACHE)
    const item = await getJson<Item>(`/api/item/${id}`)
    const urls = new Set<string>([`/api/item/${id}`, `/api/marks/${id}`])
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
    const total = () => docs.length + urls.size + (item.audio ? 1 : 0)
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
    if (item.audio) bytes += await put(item.audio.url)
    const list = savedList()
    list[id] = { id, title: item.title, bytes, at: Date.now(), audio: !!item.audio }
    setSaved(list)
  } finally {
    running.delete(id)
  }
}

export function cancelSave(id: string) {
  running.get(id)?.abort()
}

export async function removeItem(id: string) {
  const cache = await caches.open(CACHE)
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
  const list = savedList()
  delete list[id]
  setSaved(list)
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
  return { usage: est?.usage ?? 0, quota: est?.quota ?? 0, persisted: !!persisted }
}
