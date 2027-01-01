import { native, nativeOwns } from '../reader/native.ts'
import { guestCode } from './guest.ts'
// 呼叫伺服器。斷線時進度先存手機，連上再補送。
export class LoginNeeded extends Error {}

// 最近一次取資料是不是從手機裡的快取拿的（＝連不到伺服器）
export const conn = { cached: false }

export async function getJson<T>(url: string, signal?: AbortSignal): Promise<T> {
  guard(url)
  const r = await fetch(url, { credentials: 'same-origin', signal })
  conn.cached = r.headers.get('x-tandem-cache') === '1'
  if (r.status === 401) throw new LoginNeeded()
  if (!r.ok) throw new HttpError(r.status, url)
  return r.json()
}

// 離線優先：只看手機裡存過的那份（不碰網路），沒有就回 null
export async function cachedJson<T>(url: string): Promise<T | null> {
  if (guestCode) return null
  try {
    const r = await caches.match(url)
    return r ? ((await r.json()) as T) : null
  } catch {
    return null
  }
}

// 訪客模式一律不碰 /api/：Fred 已登入的瀏覽器打開分享網址時，伺服器擋不住，只能靠這裡不發
function guard(url: string) {
  if (guestCode && (!url.startsWith(`/s/${guestCode}/`) || /(?:\.|%2e){2}/i.test(url))) throw new Error('guest: ' + url)
}

export class HttpError extends Error {
  status: number
  constructor(
    status: number,
    url: string,
  ) {
    super(`${status} ${url}`)
    this.status = status
  }
}

// 把錯誤翻成一句白話＋建議的下一步
export function plainError(e: unknown): { text: string; kind: 'offline' | 'missing' | 'format' | 'server' } {
  if (e instanceof HttpError) {
    if (e.status === 404) return { kind: 'missing', text: '找不到這個檔案，可能被移走或改名了。' }
    if (e.status === 415 || e.status === 422) return { kind: 'format', text: '這個檔案的格式讀不懂。' }
    return { kind: 'server', text: `伺服器出了問題（代碼 ${e.status}），稍後再試。` }
  }
  if (e instanceof TypeError || !navigator.onLine) return { kind: 'offline', text: '連不到伺服器，可能沒有網路。' }
  return { kind: 'format', text: '這個檔案讀到一半出錯，可能檔案本身有問題。' }
}

export async function send(method: string, url: string, body?: unknown) {
  if (guestCode) throw new Error('guest: ' + url)
  const r = await fetch(url, {
    method,
    credentials: 'same-origin',
    headers: body ? { ...(native && url.startsWith('/api/progress/') ? { 'X-Tandem-Writer': 'web' } : {}), 'Content-Type': 'application/json' } : {},
    body: body ? JSON.stringify(body) : undefined,
  })
  if (r.status === 401) throw new LoginNeeded()
  return r
}

type ShareOptions = { marks: boolean; notes: boolean; s2t: boolean }
export type ShareView = ShareOptions & {
  code: string
  item: string | null
  title: string | null
  author: string | null
  url: string
  created: number
}

// 分享時附在網址前的文字，照預覽標題規則「標題｜作者」（沒作者或標題已含作者就不加）
export function shareText(title: string, author?: string | null) {
  return author && !title.includes(author) ? `${title}｜${author}` : title
}

export async function sharingEnabled() {
  return !!(await getJson<{ publicBase: string | null }>('/api/me')).publicBase
}

export async function getShare(id: string): Promise<ShareView | null> {
  const view = await getJson<ShareView | { code?: never }>(`/api/share/${id}`)
  return view.code ? view : null
}

export async function putShare(id: string, options: ShareOptions): Promise<ShareView> {
  const url = `/api/share/${id}`
  const response = await send('PUT', url, options)
  if (!response.ok) throw new HttpError(response.status, url)
  return response.json()
}

export async function deleteShare(code: string) {
  const url = `/api/shares/${code}`
  const response = await send('DELETE', url)
  if (!response.ok) throw new HttpError(response.status, url)
  return (await response.json()).ok as boolean
}

export function listShares() {
  return getJson<ShareView[]>('/api/shares')
}

export type Pos = { ch: number; off?: number; ctx?: string; cue?: number; sec?: number; frac?: number; at: number }

const PENDING = 'tandem:pending'
const LOCAL = 'tandem:pos:'

export function localPos(id: string): Pos | null {
  if (guestCode) return null
  try {
    return JSON.parse(localStorage.getItem(LOCAL + id) ?? 'null')
  } catch {
    return null
  }
}

export function adoptPos(id: string, pos: Pos) {
  if (pos.at > (localPos(id)?.at ?? -1)) localStorage.setItem(LOCAL + id, JSON.stringify(pos))
}

export function pickPos(id: string, server: Pos | null) {
  const injected = native ? window.__tandemNativePos?.[id] : null
  return [server, injected].reduce<Pos | null>((best, p) =>
    p && (!best || p.at > best.at) ? p : best, localPos(id))
}

// 收到 ready 前不知道誰負責這本書，每本只暫存最新一筆。
const beforeReady = new Map<string, Pos>()

export function savePos(id: string, pos: Pos, push: boolean) {
  if (guestCode) return
  if (native && !native.readyReceived) {
    if (pos.at > (beforeReady.get(id)?.at ?? -1)) beforeReady.set(id, pos)
    return
  }
  if (nativeOwns(id)) return
  localStorage.setItem(LOCAL + id, JSON.stringify(pos))
  const pend = pending()
  pend[id] = pos
  localStorage.setItem(PENDING, JSON.stringify(pend))
  if (push) flush()
}

function pending(): Record<string, Pos> {
  try {
    return JSON.parse(localStorage.getItem(PENDING) ?? '{}')
  } catch {
    return {}
  }
}

let flushing = false
export async function flush() {
  if (guestCode || flushing || (native && !native.readyReceived)) return
  // session 的 ready.then(flush) 會在這裡依照已確認的寫入權逐本處理。
  for (const [id, pos] of beforeReady) {
    if (!nativeOwns(id) && pos.at > (pickPos(id, null)?.at ?? -1)) savePos(id, pos, false)
  }
  beforeReady.clear()
  flushing = true
  try {
    const pend = pending()
    for (const [id, pos] of Object.entries(pend)) {
      if (nativeOwns(id)) continue
      try {
        const r = await send('PUT', `/api/progress/${id}`, pos)
        if (r.ok || r.status === 409) {
          const now = pending()
          if (now[id]?.at === pos.at) delete now[id]
          localStorage.setItem(PENDING, JSON.stringify(now))
        }
      } catch {
        break
      }
    }
  } finally {
    flushing = false
  }
}

// 切到背景時用 sendBeacon：頁面被收掉也送得出去
export function beacon(id: string, pos: Pos) {
  if (guestCode || nativeOwns(id) || !navigator.sendBeacon) return
  navigator.sendBeacon(`/api/progress/${id}`, new Blob([JSON.stringify(pos)], { type: 'application/json' }))
}

if (!guestCode) addEventListener('online', () => flush())
