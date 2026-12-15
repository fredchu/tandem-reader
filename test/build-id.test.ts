import { test } from 'node:test'
import assert from 'node:assert/strict'
import { scriptFromHtml, isNewer } from '../shared/build-id.ts'

const src = '/assets/index-AbC123.js'

test('scriptFromHtml reads the Vite module entry', () => {
  assert.equal(scriptFromHtml(`<script type="module" crossorigin src="${src}"></script>`), src)
})

test('scriptFromHtml accepts reordered attributes and optional crossorigin', () => {
  assert.equal(scriptFromHtml(`<script src="${src}" crossorigin type="module"></script>`), src)
  assert.equal(scriptFromHtml(`<script src='${src}' type='module'></script>`), src)
})

test('scriptFromHtml returns null without a matching module script', () => {
  assert.equal(scriptFromHtml('<html><body>No scripts</body></html>'), null)
  assert.equal(scriptFromHtml(`<script src="${src}"></script>`), null)
  assert.equal(scriptFromHtml('<script type="module" src="/src/main.ts"></script>'), null)
})

test('scriptFromHtml does not confuse modulepreload links with the entry', () => {
  const preload = '<link rel="modulepreload" crossorigin href="/assets/vendor-Other.js">'
  assert.equal(scriptFromHtml(preload), null)
  assert.equal(scriptFromHtml(`${preload}<script type="module" src="${src}"></script>`), src)
})

test('scriptFromHtml returns the first matching module', () => {
  assert.equal(scriptFromHtml(`<script type="module" src="${src}"></script><script type="module" src="/assets/second-X.js"></script>`), src)
})

test('isNewer requires two non-null, different identities', () => {
  assert.equal(isNewer(src, src), false)
  assert.equal(isNewer(src, '/assets/index-New.js'), true)
  assert.equal(isNewer(null, src), false)
  assert.equal(isNewer(src, null), false)
  assert.equal(isNewer(null, null), false)
})

test('相對路徑的入口沿用根路徑的版本識別', () => {
  assert.equal(scriptFromHtml(`<script type="module" src=".${src}"></script>`), src)
})
