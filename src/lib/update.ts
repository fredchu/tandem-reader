import { isNewer, scriptFromHtml } from '../../shared/build-id'

export async function checkUpdate(): Promise<'new' | 'same' | 'offline'> {
  try {
    const res = await fetch('/index.html?fresh=' + Date.now(), { cache: 'no-store' })
    if (res.status !== 200) return 'offline'
    const remote = scriptFromHtml(await res.text())
    const current = document.querySelector('script[type="module"][src^="/assets/"]')?.getAttribute('src') ?? null
    return isNewer(current, remote) ? 'new' : 'same'
  } catch {
    return 'offline'
  }
}

// 回傳 false＝連不上伺服器，什麼都沒動（先清掉外殼再抓不到，離線就打不開了）
export async function applyUpdate(): Promise<boolean> {
  const now = Date.now()
  const previous = Number(sessionStorage.getItem('tandem-updating'))
  if (previous && now - previous < 20_000) return true
  const probe = await fetch('/index.html?fresh=' + now, { cache: 'no-store' }).catch(() => null)
  if (!probe?.ok) return false
  sessionStorage.setItem('tandem-updating', String(now))

  const workers = navigator.serviceWorker
  const reg = await workers?.getRegistration().catch(() => undefined)
  if (reg) {
    let changed = false
    let finish = () => {}
    const onChange = () => { changed = true; finish() }
    workers.addEventListener('controllerchange', onChange)
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      await reg.update().catch(() => {})
      if (!changed && (reg.installing || reg.waiting)) {
        await new Promise<void>((resolve) => {
          finish = resolve
          timer = setTimeout(resolve, 5000)
        })
      }
    } finally {
      clearTimeout(timer)
      workers.removeEventListener('controllerchange', onChange)
    }
  }

  const keys = await caches.keys()
  await Promise.all(keys.filter((key) => key.startsWith('tandem-shell')).map((key) => caches.delete(key)))
  location.reload()
  return true
}
