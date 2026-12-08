import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { listEntries, readEntry, prepareForScan } from '../../server/epub.ts'
import { zipFixture } from './zip.ts'

const root = mkdtempSync(join(tmpdir(), 'tandem-deflate-'))
const file = join(root, 'book.epub')
const timeout = setTimeout(() => {
  console.error('prepareForScan hung after large deflate stream error')
  rmSync(root, { recursive: true, force: true })
  process.exit(1)
}, 4500)
try {
  const zip = zipFixture({ chapter: randomBytes(220_000) }, true)
  assert.ok(zip.readUInt32LE(18) > 200_000)
  writeFileSync(file, zip)
  await listEntries(file)
  const corrupted = Buffer.from(zip)
  corrupted.fill(0xff, 30 + Buffer.byteLength('chapter'), 30 + Buffer.byteLength('chapter') + 200_000)
  writeFileSync(file, corrupted)
  await assert.rejects(readEntry(file, 'chapter'))
  const warnings: unknown[][] = []
  const warn = console.warn
  console.warn = (...args) => { warnings.push(args) }
  try {
    await prepareForScan()
    assert.deepEqual(warnings, [])
  } finally {
    console.warn = warn
  }
} finally {
  clearTimeout(timeout)
  rmSync(root, { recursive: true, force: true })
}
