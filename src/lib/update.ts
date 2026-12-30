import { currentScriptPath, isNewer, scriptFromHtml } from '../../shared/build-id'

export async function checkUpdate(): Promise<'new' | 'same' | 'offline'> {
  try {
    const res = await fetch('/index.html?fresh=' + Date.now(), { cache: 'no-store' })
    if (res.status !== 200) return 'offline'
    const remote = scriptFromHtml(await res.text())
    const current = currentScriptPath()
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

  if (workers && !await prepareShell()) return false
  sessionStorage.setItem('tandem-updating', String(now))
  location.reload()
  return true
}

// 重新整理鍵：裝成 app 沒有瀏覽器的重新整理。有新版就連程式一起換。
// 回傳 false＝連不上伺服器，留在原畫面
export async function refreshPage(): Promise<boolean> {
  const state = await Promise.race([
    checkUpdate(),
    new Promise<'offline'>((resolve) => setTimeout(() => resolve('offline'), 8000)),
  ])
  if (state === 'offline') return false
  if (state === 'new') await applyUpdate()
  location.reload()
  return true
}

export function prepareShell(): Promise<boolean> {
  const worker = navigator.serviceWorker?.controller
  if (!worker) return Promise.resolve(false)
  return new Promise(resolve => {
    const { port1, port2 } = new MessageChannel()
    const finish = (ok: boolean) => {
      clearTimeout(timer)
      port1.close()
      resolve(ok)
    }
    const timer = setTimeout(() => finish(false), 15000)
    port1.onmessage = e => finish(e.data === true)
    try { worker.postMessage('prepareShell', [port2]) } catch { finish(false) }
  })
}
