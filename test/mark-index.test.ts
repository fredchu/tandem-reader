import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { buildSync } from 'esbuild'
import { readMeta, readEntry, sanitizeDoc, forget } from '../server/epub.ts'
import { htmlMarkIndex } from '../server/marks.ts'
import { footnoteChapter, marksBook } from './fixtures/marks-book.ts'

const chrome = process.env.TANDEM_TEST_CHROME ?? (process.platform === 'darwin' ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' : '/usr/bin/chromium')

test('real browser: complete legacy and shared indices match for every chapter, and server matches sanitized DOM', { skip: !existsSync(chrome) }, async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'tandem-mark-index-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const notes = join(dir, 'notes.epub')
  writeFileSync(notes, marksBook([footnoteChapter]))
  const htmls: string[] = []
  for (const file of [resolve('test/fixtures/lunyu-vertical.epub'), notes]) {
    const meta = await readMeta(file)
    for (const ch of meta.spine) {
      const raw = (await readEntry(file, ch.href))!.toString('utf8')
      htmls.push(sanitizeDoc(raw, ch.href, (p) => '/api/file/id/' + p, () => null).html)
    }
    await forget(file)
  }
  const bundle = buildSync({ stdin: { contents: `
    import { buildIndex as legacy } from './test/fixtures/legacy-textindex.ts';
    import { buildIndex } from './src/reader/textindex.ts';
    const htmls = ${JSON.stringify(htmls)};
    const snapshot = (ix) => ({ T: ix.T, positions: Array.from(ix.ni, (n, k) => [ix.nodes[n].data, ix.off[k]]) });
    const results = htmls.map(html => {
      const root = document.createElement('div'); root.innerHTML = html;
      return [undefined, '.src', '.tgt'].map(skip => [snapshot(legacy(root, skip)), snapshot(buildIndex(root, skip))]);
    });
    const pre = document.createElement('pre'); pre.id = 'result';
    pre.textContent = btoa(Array.from(new TextEncoder().encode(JSON.stringify(results)), c => String.fromCharCode(c)).join(''));
    document.body.append(pre);
  `, resolveDir: process.cwd(), loader: 'ts' }, bundle: true, write: false, format: 'iife' }).outputFiles[0].text
  const page = join(dir, 'index.html')
  writeFileSync(page, '<body><script>' + bundle.replace(/<\/script/gi, '<\\/script') + '</script>')
  const dom = execFileSync(chrome, ['--headless', '--no-sandbox', '--disable-gpu', '--disable-background-networking', '--user-data-dir=' + join(dir, 'profile'), '--dump-dom', 'file://' + page], { encoding: 'utf8', maxBuffer: 50 * 1024 * 1024, timeout: 60_000, stdio: ['ignore', 'pipe', 'pipe'] })
  const encoded = dom.match(/<pre id="result">([^<]+)<\/pre>/)?.[1]
  assert.ok(encoded, dom.slice(-2000))
  const results = JSON.parse(Buffer.from(encoded, 'base64').toString('utf8'))
  results.forEach((variants: any[], i: number) => {
    for (const [old, current] of variants) assert.deepEqual(current, old, `chapter ${i}: every indexed character retains its DOM node and offset`)
    const server = htmlMarkIndex(htmls[i])
    assert.equal(server.T, variants[0][0].T, `server chapter ${i}`)
    assert.deepEqual(Array.from(server.ni, (n, k) => [server.nodes[n].text, server.off[k]]), variants[0][0].positions, `server chapter ${i}: complete offsets`)
  })
  console.log(`Compared ${htmls.length} sanitized chapters; all legacy/shared/server character offsets identical`)
})
