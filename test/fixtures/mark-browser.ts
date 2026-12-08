import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

export async function markBrowser(url: string, run: (evaluate: (expression: string) => Promise<any>, command: (method: string, params?: object) => Promise<any>) => Promise<void>) {
  const dir = mkdtempSync(join(tmpdir(), 'tandem-marks-ui-'))
  const chrome = process.env.TANDEM_TEST_CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
  const child = spawn(chrome, ['--headless', '--no-sandbox', '--disable-gpu', '--remote-debugging-port=0', '--user-data-dir=' + dir, 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] })
  let socket: WebSocket | undefined
  try {
    const endpoint = await new Promise<string>((resolve, reject) => {
      let log = ''
      const timer = setTimeout(() => reject(new Error('Chrome DevTools timeout: ' + log)), 15_000)
      child.on('error', reject)
      child.stderr.on('data', (b) => {
        log += b
        const ws = log.match(/DevTools listening on (ws:\/\/[^\s]+)/)?.[1]
        if (ws) { clearTimeout(timer); resolve(ws) }
      })
    })
    socket = new WebSocket(endpoint)
    await once(socket, 'open')
    let seq = 0, sessionId: string | undefined
    const pending = new Map<number, { resolve: (value: any) => void; reject: (error: Error) => void }>()
    socket.addEventListener('message', (event) => {
      const m = JSON.parse(String(event.data))
      if (!m.id) return
      const p = pending.get(m.id)
      pending.delete(m.id)
      if (m.error) p?.reject(new Error(JSON.stringify(m.error)))
      else p?.resolve(m.result)
    })
    const command = (method: string, params: object = {}) => new Promise<any>((resolve, reject) => {
      const id = ++seq
      const timer = setTimeout(() => { pending.delete(id); reject(new Error('CDP timeout: ' + method)) }, 20_000)
      pending.set(id, { resolve: (v) => { clearTimeout(timer); resolve(v) }, reject: (e) => { clearTimeout(timer); reject(e) } })
      socket!.send(JSON.stringify({ id, method, params, sessionId }))
    })
    const target = await command('Target.createTarget', { url: 'about:blank' })
    sessionId = (await command('Target.attachToTarget', { targetId: target.targetId, flatten: true })).sessionId
    await command('Page.enable')
    await command('Page.navigate', { url })
    const evaluate = async (expression: string) => {
      const r = await command('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })
      if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails))
      return r.result.value
    }
    await run(evaluate, command)
  } finally {
    socket?.close()
    if (child.exitCode === null && child.signalCode === null) {
      const closed = once(child, 'close'); child.kill('SIGTERM')
      const timer = setTimeout(() => child.kill('SIGKILL'), 3000)
      try { await closed } finally { clearTimeout(timer) }
    }
    rmSync(dir, { recursive: true, force: true })
  }
}
