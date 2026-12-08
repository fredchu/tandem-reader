import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, writeFileSync, rmSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { buildSync } from 'esbuild'

const chrome = process.env.TANDEM_TEST_CHROME ?? (process.platform === 'darwin' ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' : '/usr/bin/chromium')
test('R2 #6: real browser selectionMark excludes noteref and sup anchors, preserving index offsets', { skip: !existsSync(chrome) }, (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'marks-r2-browser-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const bundle = buildSync({ stdin: { contents: `
    import { Book } from './src/reader/engine.ts';
    import { buildIndex } from './src/reader/textindex.ts';
    const root = document.createElement('div'); document.body.append(root);
    root.innerHTML = '<p>Before<a epub:type="noteref">1</a>middle<sup>note<a>2</a></sup><a role="doc-noteref">3</a>after</p>';
    const range = document.createRange(); range.selectNodeContents(root);
    getSelection().removeAllRanges(); getSelection().addRange(range);
    const mark = Book.prototype.selectionMark.call({root, ix: buildIndex(root)});
    document.body.innerHTML = '<pre id="result">' + JSON.stringify(mark) + '</pre>';
  `, resolveDir: process.cwd(), loader: 'ts' }, bundle: true, write: false, format: 'iife' }).outputFiles[0].text
  const page = join(dir, 'index.html'); writeFileSync(page, '<body><script>' + bundle.replace(/<\/script/gi, '<\\/script') + '</script>')
  const dom = execFileSync(chrome, ['--headless', '--no-sandbox', '--disable-gpu', '--disable-background-networking', '--user-data-dir=' + join(dir, 'profile'), '--dump-dom', 'file://' + page], { encoding: 'utf8', timeout: 60_000, stdio: ['ignore', 'pipe', 'pipe'] })
  const result = dom.match(/<pre id="result">([^<]+)<\/pre>/)?.[1]
  assert.ok(result, dom.slice(-2000))
  assert.deepEqual(JSON.parse(result), { start: 0, end: 17, quote: 'Beforemiddleafter' })
})

test('R2 #1 #10: all reader/offline mark URLs share explicit coordinates; refresh rejection preserves existing marks', () => {
  const reader = readFileSync('src/routes/Reader.svelte', 'utf8')
  const offline = readFileSync('src/lib/offline.ts', 'utf8')
  assert.ok(reader.includes('marksUrl(id, it.settings.s2t ?? (prefs.s2t && it.simplified))'))
  assert.ok(offline.includes('marksUrl(id, item.settings.s2t ?? (prefs.s2t && item.simplified))'))
  assert.ok(offline.includes('const url = marksUrl(id, s2t)'))
  assert.ok(reader.includes('const m = await freshMarks.catch(() => null)'))
  assert.ok(reader.includes('if (m && book)'))
})
