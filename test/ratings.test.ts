import { test } from 'node:test'
import assert from 'node:assert/strict'
import { isbnOf, searchTerms, sameTitle, sameAuthor } from '../server/ratings.ts'

test('isbnOf 只認 978／979 開頭的 13 碼，忽略連字號與 uuid', () => {
  assert.equal(isbnOf('978-0-06-284682-2'), '9780062846822')
  assert.equal(isbnOf('urn:isbn:9798217180905'), '9798217180905')
  assert.equal(isbnOf('urn:uuid:5BEB296D-E55F-4041-9E8C-BF56109D45D2'), null)
  assert.equal(isbnOf(''), null)
})

test('searchTerms 去掉副標與書店括號，中文書有原文作者名就用原文名', () => {
  assert.deepEqual(searchTerms('Atomic Habits: Tiny Changes', 'James Clear'), { title: 'Atomic Habits', query: 'Atomic Habits James Clear' })
  assert.deepEqual(searchTerms('財富階梯', '尼克．馬朱利 Nick Maggiulli'), { title: '財富階梯', query: '財富階梯 Nick Maggiulli' })
  assert.deepEqual(searchTerms('AI世界的底層邏輯【電子書獨家】', '程世嘉'), { title: 'AI世界的底層邏輯', query: 'AI世界的底層邏輯 程世嘉' })
  assert.deepEqual(searchTerms('連結', '哈拉瑞; 林俊宏'), { title: '連結', query: '連結 哈拉瑞' })
})

test('sameTitle 對得上同一本、擋掉別本', () => {
  assert.ok(sameTitle('Atomic Habits', 'Atomic Habits: An Easy & Proven Way'))
  assert.ok(sameTitle('槍炮、病菌與鋼鐵', '槍炮、病菌與鋼鐵：人類社會的命運'))
  assert.ok(!sameTitle('Nexus', 'Sapiens'))
  assert.ok(!sameTitle('', 'Anything'))
})

test('sameAuthor 書名撞名時靠作者擋，只有中文名就不比', () => {
  assert.ok(sameAuthor('Dalio, Ray', ['Ray Dalio']))
  assert.ok(!sameAuthor('Dalio, Ray', ['William James']))
  assert.ok(sameAuthor('尼克．馬朱利 Nick Maggiulli', ['Nick Maggiulli']))
  assert.ok(sameAuthor('哈拉瑞', ['Yuval Noah Harari']))
})
