import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { syncBuiltinESMExports } from 'node:module'
import { spawnSync } from 'node:child_process'
import yauzl from 'yauzl'
import { listEntries, prepareForScan } from '../server/epub.ts'
import { zipFixture } from './fixtures/zip.ts'

process.env.TANDEM_SMB_CACHE_SETTLE_MS = '0'
process.env.TANDEM_EPUB_CLOSE_TIMEOUT_MS = '100'

function fixture(t: TestContext) {
  const root = fs.mkdtempSync(join(tmpdir(), 'tandem-lifecycle-'))
  const file = join(root, 'book.epub')
  t.after(async () => {
    await prepareForScan()
    fs.rmSync(root, { recursive: true, force: true })
  })
  return file
}

function trackDescriptors(t: TestContext, file: string) {
  const descriptors = new Set<number>()
  const open = fs.openSync
  const close = fs.closeSync
  const opening = t.mock.method(fs, 'openSync', (...args: Parameters<typeof fs.openSync>) => {
    const fd = open(...args)
    if (args[0] === file) descriptors.add(fd)
    return fd
  })
  const closing = t.mock.method(fs, 'closeSync', (fd: number) => {
    close(fd)
    descriptors.delete(fd)
  })
  syncBuiltinESMExports()
  t.after(() => {
    // 失敗的基準版本也要釋放實際打開的把手，避免測試本身留下資源。
    for (const fd of descriptors) close(fd)
    opening.mock.restore()
    closing.mock.restore()
    syncBuiltinESMExports()
  })
  return descriptors
}

test('openTrimmed releases its fd when fromRandomAccessReader rejects', async (t) => {
  const file = fixture(t)
  const zip = zipFixture({ chapter: 'text' })
  zip.writeUInt16LE(1, zip.length - 22 + 4)
  fs.writeFileSync(file, Buffer.concat([zip, Buffer.from('x')]))
  const descriptors = trackDescriptors(t, file)
  await assert.rejects(listEntries(file), /multi-disk/)
  assert.equal(descriptors.size, 0)
})

test('openTrimmed releases its fd when fstatSync throws', async (t) => {
  const file = fixture(t)
  fs.writeFileSync(file, Buffer.concat([zipFixture({ chapter: 'text' }), Buffer.from('x')]))
  const descriptors = trackDescriptors(t, file)
  const fstat = t.mock.method(fs, 'fstatSync', () => { throw new Error('fstat failed') })
  syncBuiltinESMExports()
  t.after(() => { fstat.mock.restore(); syncBuiltinESMExports() })
  await assert.rejects(listEntries(file), /fstat failed/)
  assert.equal(descriptors.size, 0)
})

test('prepareForScan bounds a close event that never arrives and still settles SMB cache', async (t) => {
  const file = fixture(t)
  fs.writeFileSync(file, zipFixture({ chapter: 'text' }))
  const open = yauzl.open
  t.mock.method(yauzl, 'open', (path: string, options: yauzl.Options, cb: (err: Error | null, zip?: yauzl.ZipFile) => void) => {
    open(path, options, (err, zip) => {
      if (zip) {
        const close = zip.close.bind(zip)
        zip.close = () => { close(); zip.removeAllListeners('close') }
      }
      cb(err, zip)
    })
  })
  await listEntries(file)
  const warn = t.mock.method(console, 'warn')
  process.env.TANDEM_SMB_CACHE_SETTLE_MS = '40'
  const start = Date.now()
  try {
    await Promise.race([prepareForScan(), new Promise((_, reject) => setTimeout(() => reject(new Error('close hung')), 1000))])
    assert.ok(Date.now() - start >= 130)
    assert.ok(warn.mock.calls.some(({ arguments: args }) => String(args[0]).includes('close')))
  } finally {
    process.env.TANDEM_SMB_CACHE_SETTLE_MS = '0'
  }
})

test('prepareForScan bounds a pending index and closes it if opening finishes late', async (t) => {
  const file = fixture(t)
  fs.writeFileSync(file, zipFixture({ chapter: 'text' }))
  const open = yauzl.open
  let resume: (() => void) | undefined
  let closed = false
  t.mock.method(yauzl, 'open', (path: string, options: yauzl.Options, cb: (err: Error | null, zip?: yauzl.ZipFile) => void) => {
    resume = () => open(path, options, (err, zip) => {
      zip?.once('close', () => { closed = true })
      cb(err, zip)
    })
  })
  const reading = listEntries(file)
  const warn = t.mock.method(console, 'warn')
  await prepareForScan()
  assert.ok(warn.mock.calls.some(({ arguments: args }) => String(args[0]).includes('close')))
  assert.ok(resume)
  resume()
  await reading
  await new Promise((resolve) => setTimeout(resolve, 20))
  assert.equal(closed, true)
})

test('prepareForScan tolerates close errors and still waits before reopening readers', async (t) => {
  const file = fixture(t)
  fs.writeFileSync(file, Buffer.concat([zipFixture({ chapter: 'text' }), Buffer.from('x')]))
  await listEntries(file)
  const close = fs.closeSync
  const closing = t.mock.method(fs, 'closeSync', (fd: number) => {
    close(fd)
    throw new Error('injected close failure')
  })
  syncBuiltinESMExports()
  const warn = t.mock.method(console, 'warn')
  process.env.TANDEM_SMB_CACHE_SETTLE_MS = '40'
  try {
    const start = Date.now()
    const refreshing = prepareForScan()
    const reading = listEntries(file)
    await assert.doesNotReject(refreshing)
    assert.ok(Date.now() - start >= 35)
    assert.equal((await reading).length, 1)
    assert.ok(warn.mock.calls.some(({ arguments: args }) => String(args[0]).includes('close')))
  } finally {
    closing.mock.restore()
    syncBuiltinESMExports()
    process.env.TANDEM_SMB_CACHE_SETTLE_MS = '0'
  }
})

test('openIndex waits through consecutive refreshes before opening a reader', async (t) => {
  const file = fixture(t)
  fs.writeFileSync(file, zipFixture({ chapter: 'text' }))
  process.env.TANDEM_SMB_CACHE_SETTLE_MS = '40'
  try {
    let next: Promise<void> | undefined
    let nextFinished = false
    const first = prepareForScan()
    void first.then(() => { next = prepareForScan().then(() => { nextFinished = true }) })
    await listEntries(file)
    assert.equal(nextFinished, true)
    await next
  } finally {
    process.env.TANDEM_SMB_CACHE_SETTLE_MS = '0'
  }
})

test('large deflate entry error after in-place overwrite cannot hang prepareForScan', () => {
  const result = spawnSync(process.execPath, ['--experimental-strip-types', 'test/fixtures/epub-deflate-error.ts'], {
    cwd: process.cwd(), encoding: 'utf8', timeout: 7000,
    env: { ...process.env, TANDEM_SMB_CACHE_SETTLE_MS: '0', TANDEM_EPUB_CLOSE_TIMEOUT_MS: '100' },
  })
  assert.equal(result.status, 0, result.stderr || String(result.error))
})
