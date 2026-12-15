import { test } from 'node:test'
import assert from 'node:assert/strict'
import { runInNewContext } from 'node:vm'
import { buildSync } from 'esbuild'

const bundle = buildSync({
  entryPoints: ['src/lib/update.ts'], bundle: true, format: 'iife', globalName: 'api', write: false,
}).outputFiles[0].text

test('新版檢查能跨入口格式比較，也認得已更新的相對路徑', async () => {
  let current = '/assets/index-old.js'
  const api = runInNewContext(bundle + ';api', {
    fetch: async () => new Response('<script type="module" src="./assets/index-new.js"></script>'),
    document: { querySelectorAll: () => [{ getAttribute: () => current }] },
  })
  assert.equal(await api.checkUpdate(), 'new')
  current = '/assets/index-new.js'
  assert.equal(await api.checkUpdate(), 'same')
  current = './assets/index-old.js'
  assert.equal(await api.checkUpdate(), 'new')
})
