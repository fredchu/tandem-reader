import { test } from 'node:test'
import assert from 'node:assert/strict'
import { canEditPairs } from '../server/config.ts'

test('沒設 pairEditors：每個人都能改配對', () => {
  assert.equal(canEditPairs({ pairEditors: null }, 'fred'), true)
  assert.equal(canEditPairs({ pairEditors: null }, 'bocky'), true)
})
test('設了 pairEditors：只有名單上的人能改', () => {
  assert.equal(canEditPairs({ pairEditors: ['fred'] }, 'fred'), true)
  assert.equal(canEditPairs({ pairEditors: ['fred'] }, 'bocky'), false)
  assert.equal(canEditPairs({ pairEditors: [] }, 'fred'), false)
})
