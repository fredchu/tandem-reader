// 並讀的離線小幫手
// - 網站外殼：離線優先，有存過就馬上用，同時在背景抓新版（下次打開生效）
// - 存到手機的書：先用快取，沒有才抓網路
// - 音檔：快取裡有整檔時，自己切出瀏覽器要的那一段（Safari 播放一定會要分段）
const SHELL = 'tandem-shell-v2'
const BOOKS = 'tandem-books-v1'
const SHELL_URLS = ['/silence.m4a', '/manifest.webmanifest', '/icon.svg', '/favicon.svg', '/icon-192.png', '/icon-512.png', '/icon-180.png']


// 同一次更新先存齊所有帶指紋的程式和樣式，最後才替換入口。
let updating
function prepareShell() {
  if (!updating) updating = refreshShell().finally(() => { updating = undefined })
  return updating
}

async function refreshShell() {
  const cache = await caches.open(SHELL)
  const index = await fetch('/index.html', { cache: 'no-store' })
  if (!index.ok) throw new Error('入口下載失敗')
  const html = await index.clone().text()
  const urls = [...html.matchAll(/(?:src|href)=["']\.?(\/assets\/[^"']+\.(?:js|css)(?:\?[^"']*)?)["']/g)].map(m => m[1])
  if (!urls.some(u => /\.js(\?|$)/.test(u))) throw new Error('入口缺少程式')
  await Promise.all(urls.map(async url => {
    if (await cache.match(url)) return
    const res = await fetch(url)
    if (!res.ok || res.headers.get('content-type')?.includes('text/html')) throw new Error(url)
    await cache.put(url, res)
  }))
  await cache.put('/index.html', index)
}

self.addEventListener('install', e => {
  e.waitUntil(Promise.all([
    prepareShell(),
    caches.open(SHELL).then(c => Promise.all(SHELL_URLS.map(u => c.add(u).catch(() => {})))),
  ]).then(() => self.skipWaiting()))
})

self.addEventListener('message', e => {
  if (e.data === 'prepareShell') {
    e.waitUntil(prepareShell().then(() => e.ports[0].postMessage(true), () => e.ports[0].postMessage(false)))
  }
})
self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('tandem-shell') && k !== SHELL).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  )
})

function timeout(p, ms) {
  return Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), ms))])
}

// 從快取拿的回應加一個標頭，網頁才知道「現在是離線資料」（navigator.onLine 常常不準）
async function tagged(res) {
  const h = new Headers(res.headers)
  h.set('x-tandem-cache', '1')
  return new Response(await res.blob(), { status: res.status, statusText: res.statusText, headers: h })
}

async function networkFirst(req, cacheName) {
  const cache = await caches.open(cacheName)
  try {
    const res = await timeout(fetch(req), 6000)
    if (res.ok) cache.put(req, res.clone())
    else if (res.status >= 500) {
      const hit = await cache.match(req)
      if (hit) return tagged(hit)
    }
    return res
  } catch (err) {
    const hit = (await cache.match(req)) || (await caches.match(req))
    if (hit) return tagged(hit)
    throw err
  }
}

// 有存過就馬上回，同時在背景更新；沒存過才等網路
async function staleWhileRevalidate(req, cacheName) {
  const cache = await caches.open(cacheName)
  const hit = await cache.match(req)
  const update = fetch(req)
    .then((res) => {
      if (res.ok) cache.put(req, res.clone())
      return res
    })
  if (hit) {
    update.catch(() => {})
    return hit
  }
  return update
}

async function cacheFirst(req) {
  const hit = await caches.match(req)
  if (hit) return hit
  return fetch(req)
}

// 打包後的程式檔名帶指紋，內容永遠不變：有就用，沒有就抓並存起來
async function assets(req) {
  const hit = await caches.match(req)
  if (hit) return hit
  const res = await fetch(req)
  if (res.ok) {
    const copy = res.clone()
    caches.open(SHELL).then((c) => c.put(req, copy))
  }
  return res
}

async function audio(req) {
  const hit = await caches.match(req.url)
  if (!hit) return fetch(req)
  const blob = await hit.blob()
  const size = blob.size
  const type = hit.headers.get('content-type') || 'audio/mp4'
  const range = req.headers.get('range')
  if (!range) return new Response(blob, { status: 200, headers: { 'Content-Type': type, 'Content-Length': String(size), 'Accept-Ranges': 'bytes' } })
  const m = /bytes=(\d*)-(\d*)/.exec(range)
  let start = m && m[1] ? Number(m[1]) : NaN
  let end = m && m[2] ? Number(m[2]) : size - 1
  if (isNaN(start)) {
    start = size - end
    end = size - 1
  }
  end = Math.min(end, size - 1)
  if (start > end || start >= size) return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${size}` } })
  return new Response(blob.slice(start, end + 1), {
    status: 206,
    headers: {
      'Content-Type': type,
      'Content-Length': String(end - start + 1),
      'Content-Range': `bytes ${start}-${end}/${size}`,
      'Accept-Ranges': 'bytes',
    },
  })
}

self.addEventListener('fetch', (e) => {
  const req = e.request
  if (req.method !== 'GET') return
  const url = new URL(req.url)
  if (url.origin !== location.origin) return
  const p = url.pathname
  if (p.startsWith('/s/') || p === '/robots.txt') return
  if (p.startsWith('/api/audio/')) return e.respondWith(audio(req))
  if (/^\/api\/(doc|css|file|img|cover|vtt|md)\//.test(p)) return e.respondWith(cacheFirst(req))
  if (p.startsWith('/api/item/') && url.searchParams.has('saved')) return e.respondWith(cacheFirst(req))
  if (/^\/api\/(item|marks|library)/.test(p)) return e.respondWith(networkFirst(req, BOOKS))
  if (p.startsWith('/api/')) return
  if (p.startsWith('/assets/')) return e.respondWith(assets(req))
  if (url.searchParams.has('fresh')) return
  // 其餘都是網站外殼（單頁 app：任何路徑都回 index.html）
  if (req.mode === 'navigate' || p === '/index.html' || p === '/') {
    const update = prepareShell()
    e.waitUntil(update.catch(() => {}))
    return e.respondWith(caches.open(SHELL).then(async cache =>
      (await cache.match('/index.html')) || update.then(() => cache.match('/index.html')).catch(() => fetch(req))))
  }
  e.respondWith(staleWhileRevalidate(req, SHELL))
})
