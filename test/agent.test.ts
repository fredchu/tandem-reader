import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn, execFile } from 'node:child_process'
import { once } from 'node:events'
import { createServer } from 'node:net'
import { mkdtemp, rm, stat, mkdir, writeFile, copyFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const client = 'skills/tandem/bin/tandem'
const root = await mkdtemp(join(tmpdir(), 'tandem-agent-'))
const cleanups: (() => Promise<void>)[] = []
after(async () => {
  try {
    for (const cleanup of cleanups.reverse()) await cleanup()
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

async function freePort() {
  const socket = createServer()
  await new Promise<void>((resolve, reject) => {
    socket.once('error', reject)
    socket.listen(0, '127.0.0.1', resolve)
  })
  const address = socket.address()
  assert.ok(address && typeof address !== 'string')
  const port = address.port
  await new Promise<void>((resolve, reject) => socket.close(err => err ? reject(err) : resolve()))
  return port
}

async function startServer(password?: string, library = resolve('test/fixtures')) {
  const data = await mkdtemp(join(tmpdir(), 'tandem-server-'))
  const url = `http://127.0.0.1:${await freePort()}`
  // Do not inherit a developer's config, identity, or password settings.
  const child = spawn(process.execPath, ['--experimental-strip-types', 'server/main.ts'], {
    env: {
      PATH: process.env.PATH,
      HOME: root,
      TANDEM_DATA: data,
      TANDEM_LIBRARY: library,
      TANDEM_DIST: join(data, 'missing-dist'),
      PORT: new URL(url).port,
      HOST: '127.0.0.1',
      ...(password === undefined ? {} : { TANDEM_PASSWORD: password }),
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  let output = ''
  child.stdout.on('data', chunk => { output += chunk })
  child.stderr.on('data', chunk => { output += chunk })
  let spawnError: Error | undefined
  child.on('error', error => { spawnError = error })
  cleanups.push(async () => {
    if (child.exitCode === null && child.signalCode === null && child.pid) {
      const closed = once(child, 'close')
      child.kill('SIGTERM')
      const timer = setTimeout(() => child.kill('SIGKILL'), 3000)
      try { await closed } finally { clearTimeout(timer) }
    }
    await rm(data, { recursive: true, force: true })
  })
  let cookie = ''
  const deadline = Date.now() + 30_000
  while (Date.now() < deadline) {
    if (spawnError) throw spawnError
    if (child.exitCode !== null || child.signalCode !== null) throw new Error(`Server exited: ${output}`)
    try {
      if (password && !cookie) {
        const login = await fetch(`${url}/api/login`, {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ password }),
        })
        cookie = login.headers.get('set-cookie')?.split(';')[0] ?? ''
      }
      const response = await fetch(`${url}/api/status`, { headers: { cookie } })
      if (response.ok) {
        const status = await response.json()
        if (status.count >= 1 && status.scan.running === false) return url
      }
    } catch { /* The child may not have bound its port yet. */ }
    await new Promise(resolve => setTimeout(resolve, 200))
  }
  throw new Error(`Server did not scan fixture within 30s: ${output}`)
}

function run(url: string, args: string[], env: Record<string, string> = {}) {
  return new Promise<{ code: number; stdout: string; stderr: string }>((resolve, reject) => {
    execFile('sh', [client, ...args], {
      env: { PATH: process.env.PATH, HOME: root, TANDEM_URL: url, ...env },
      timeout: 35_000,
    }, (error, stdout, stderr) => {
      if (error && typeof error.code !== 'number') return reject(error)
      resolve({ code: error?.code as number ?? 0, stdout, stderr })
    })
  })
}

let url: string
let id: string
let title: string
before(async () => {
  url = await startServer()
  const library = await (await fetch(`${url}/api/library`)).json()
  const fixture = library.items.find((item: { kind: string; title: string }) => item.kind === 'epub' && item.title.includes('論語'))
  assert.ok(fixture, 'fixture EPUB should be scanned')
  id = fixture.id
  title = fixture.title
})

test('toc and current position quality use the real fixture chapter', async () => {
  const toc = await (await fetch(`${url}/api/toc/${id}`)).json()
  assert.equal(toc.id, id)
  assert.equal(toc.title, title)
  assert.equal(toc.kind, 'epub')
  assert.ok(toc.chapters.length > 1)
  assert.deepEqual(toc.chapters.map((ch: { n: number }) => ch.n), toc.chapters.map((_: unknown, n: number) => n))
  for (const chapter of toc.chapters) {
    assert.equal(typeof chapter.title, 'string')
    assert.equal(typeof chapter.chars, 'number')
  }
  const missing = await fetch(`${url}/api/toc/nope`)
  assert.equal(missing.status, 404)
  assert.deepEqual(await missing.json(), { error: 'not found' })
  const text = await (await fetch(`${url}/api/text/${id}?ch=1`)).text()
  const ctx = text.trim().slice(0, 24)
  assert.ok(ctx.length >= 12)
  const at = Date.now()
  async function progress(pos: object, timestamp: number) {
    const response = await fetch(`${url}/api/progress/${id}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...pos, at: timestamp }),
    })
    assert.equal(response.status, 200)
    return (await (await fetch(`${url}/api/now`)).json()).current
  }
  const exact = await progress({ ch: 1, off: 0, ctx, frac: 0.2 }, at)
  assert.equal(exact.chapterCount, toc.chapters.length)
  assert.equal(exact.chapterNumber, exact.chapter + 1)
  assert.equal(exact.posQuality, 'exact')
  const suspect = await progress({ ch: 1, off: 0, ctx: '', frac: 1 }, at + 1)
  assert.equal(suspect.posQuality, 'suspect')
  const estimated = await progress({ ch: 1, ctx: 'not present in the fixture text', frac: 0.5 }, at + 2)
  assert.equal(estimated.posQuality, 'estimated')
})

test('client reads now, toc, text, search, marks and history', async () => {
  for (const args of [['now'], ['now', '5'], ['new'], ['new', '30'], ['toc', id], ['search', title.slice(0, 2)], ['marks'], ['marks', id], ['history', id]]) {
    const result = await run(url, args)
    assert.equal(result.code, 0, result.stderr)
    const body = JSON.parse(result.stdout)
    if (args[0] === 'search') assert.ok(body.some((item: { id: string }) => item.id === id))
    if (args[0] === 'new') {
      assert.ok(Array.isArray(body.items))
      for (const item of body.items) for (const key of ['id', 'title', 'kind', 'source', 'added', 'opened', 'chars', 'audioSec', 'summary']) assert.ok(key in item, key)
    }
  }
  const text = await run(url, ['text', id, '1'])
  assert.equal(text.code, 0, text.stderr)
  assert.equal(text.stdout, await (await fetch(`${url}/api/text/${id}?ch=1`)).text())
  assert.ok(text.stdout.length > 0)
})

test('client validates arguments and reports network and chapter errors', async () => {
  const closed = `http://127.0.0.1:${await freePort()}`
  const connection = await run(closed, ['now'])
  assert.equal(connection.code, 2)
  assert.match(connection.stderr, /TANDEM_URL/)
  assert.ok(connection.stderr.includes(closed))
  for (const [args, code] of [
    [['text', id, '9999'], 4], [['toc', 'bad/id'], 4], [['unknown'], 64],
    [['now', '5', 'extra'], 64], [['new', '0'], 64], [['new', '31'], 64], [['text', id, '-1'], 4], [['now', '21'], 64],
  ] as [string[], number][]) {
    const result = await run(url, args)
    assert.equal(result.code, code, `${args}: ${result.stderr}`)
    assert.equal(result.stdout, '')
    if (args.includes('extra')) assert.match(result.stderr, /extra/)
    if (args.includes('9999')) assert.match(result.stderr, /chapter 9999 is empty or does not exist \(chapters start at 0\)/)
  }
  for (const args of [[], ['help'], ['-h'], ['--help']]) {
    const result = await run(url, args)
    assert.equal(result.code, 0)
    assert.match(result.stdout, /Usage:/)
  }
})

test('new lists a freshly added book with the fields an agent needs', async () => {
  // A fresh copy has a current modification time, so it counts as just added.
  const library = await mkdtemp(join(root, 'library-'))
  await copyFile('test/fixtures/lunyu-vertical.epub', join(library, 'lunyu-vertical.epub'))
  const freshUrl = await startServer(undefined, library)
  const result = await run(freshUrl, ['new', '1'])
  assert.equal(result.code, 0, result.stderr)
  const body = JSON.parse(result.stdout)
  assert.equal(body.days, 1)
  assert.equal(body.items.length, 1)
  const item = body.items[0]
  assert.equal(item.kind, 'epub')
  assert.equal(item.opened, false)
  assert.ok(item.chars > 0)
  assert.equal(item.audioSec, null)
  assert.equal((await fetch(`${freshUrl}/api/new?days=0`)).status, 400)
})

test('password login saves a private cookie and retries only with a password', async () => {
  const protectedUrl = await startServer('pw')
  const home = await mkdtemp(join(root, 'password-'))
  const good = await run(protectedUrl, ['now'], { HOME: home, TANDEM_PASSWORD: 'pw' })
  assert.equal(good.code, 0, good.stderr)
  JSON.parse(good.stdout)
  assert.equal((await stat(join(home, '.cache/tandem/cookie'))).mode & 0o777, 0o600)
  // Separate cookie jars ensure a previous successful login cannot mask failures.
  for (const password of ['wrong', undefined]) {
    const freshHome = await mkdtemp(join(root, 'unauthorized-'))
    const result = await run(protectedUrl, ['now'], { HOME: freshHome, ...(password ? { TANDEM_PASSWORD: password } : {}) })
    assert.equal(result.code, 3, result.stderr)
    assert.match(result.stderr, /TANDEM_PASSWORD/)
  }
  // The login cookie must not be a hash of the password alone.
  const login = await fetch(`${protectedUrl}/api/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: 'pw' }) })
  const setCookie = login.headers.get('set-cookie') ?? ''
  const { createHash } = await import('node:crypto')
  assert.ok(!setCookie.includes(createHash('sha256').update('tandem:pw').digest('hex')))
  assert.doesNotMatch(setCookie, /Secure/, 'plain http login must not set Secure')
  // Ten wrong passwords in a minute lock login, even for the right one.
  // Sent all at once: concurrent guesses must not slip past the limit.
  const burst = await Promise.all(Array.from({ length: 30 }, () => fetch(`${protectedUrl}/api/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"password":"no"}' })))
  // One wrong guess already happened above, so at most 9 more are judged; the rest are refused unread.
  assert.equal(burst.filter((r) => r.status === 403).length, 9)
  assert.equal(burst.filter((r) => r.status === 429).length, 21)
  const locked = await fetch(`${protectedUrl}/api/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"password":"pw"}' })
  assert.equal(locked.status, 429)
})

test('server refuses cross-site writes, bad input and executable book files', async () => {
  const evil = await fetch(`${url}/api/marks`, { method: 'POST', headers: { 'Content-Type': 'text/plain', Origin: 'https://evil.example' }, body: '{}' })
  assert.equal(evil.status, 403)
  const badJson = await fetch(`${url}/api/marks`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{' })
  assert.equal(badJson.status, 400)
  for (const path of ['/api/marks?limit=abc', '/api/marks?limit=-1', '/%E0%A4%A', `/api/css/${id}/%E0%A4%A`, `/api/file/${id}/%E0%A4%A`]) {
    assert.equal((await fetch(`${url}${path}`)).status, 400, path)
  }
})

test('config is parsed as data and environment variables take precedence', async () => {
  const home = await mkdtemp(join(root, 'config-'))
  await mkdir(join(home, '.config/tandem'), { recursive: true })
  await writeFile(join(home, '.config/tandem/agent.env'), `# ignored\n\nTANDEM_URL='${url}/'\nOTHER=$(exit 99)\n`)
  // No TANDEM_URL in the environment: use the quoted value from the config.
  const fromConfig = await new Promise<string>((resolve, reject) => {
    execFile('sh', [client, 'toc', id], { env: { PATH: process.env.PATH, HOME: home } }, (err, stdout) => err ? reject(err) : resolve(stdout))
  })
  assert.equal(JSON.parse(fromConfig).id, id)
  await writeFile(join(home, '.config/tandem/agent.env'), 'TANDEM_URL=http://127.0.0.1:1\n')
  assert.equal((await run(url, ['now'], { HOME: home })).code, 0)
  // Trailing comments and Windows line endings, as in the README example.
  await writeFile(join(home, '.config/tandem/agent.env'), `TANDEM_URL=${url}   # default http://127.0.0.1:8890\r\n`)
  const commented = await new Promise<number>((resolve) => {
    execFile('sh', [client, 'toc', id], { env: { PATH: process.env.PATH, HOME: home } }, (err) => resolve(typeof err?.code === 'number' ? err.code : 0))
  })
  assert.equal(commented, 0)
  // A commented TANDEM_ACCESS=cloudflared must still switch to cloudflared (missing here, so exit 2).
  await writeFile(join(home, '.config/tandem/agent.env'), 'TANDEM_ACCESS=cloudflared   # only behind Access\n')
  const access = await run(url, ['now'], { HOME: home, PATH: '/usr/bin:/bin' })
  assert.equal(access.code, 2, access.stderr)
  assert.match(access.stderr, /cloudflared/)
})

test('client is executable', async () => {
  assert.ok((await stat(client)).mode & 0o111)
})
