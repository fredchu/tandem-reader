import test from 'node:test'
import assert from 'node:assert/strict'
import { canSave, distinctPassages, searchMeaning, searchError, searchText, status, type Meaning, type Results } from '../src/lib/search.ts'

test('即使舊請求忽略取消訊號、最後才完成，也不覆蓋新結果', async () => {
  const first = new AbortController()
  let finish!: (r: Results) => void
  let shown = ''
  const old = searchText('舊詞', '全部', [], false, first.signal, (_, signal) => {
    assert.equal(signal, first.signal)
    return new Promise(resolve => { finish = resolve })
  }).then(() => { shown = '舊詞' })
  first.abort()
  await searchText('新詞', '全部', [], false, new AbortController().signal, async () => ({ hits: [] }))
  shown = '新詞'
  finish({ hits: [] })
  await assert.rejects(old, { name: 'AbortError' })
  assert.equal(shown, '新詞')
})

test('意思結果獨立取消、依書章去重並保留服務狀態', async () => {
  const first = new AbortController()
  let finish!: (r: Meaning) => void
  const old = searchMeaning('舊的描述', '全部', [], true, first.signal, () => new Promise(resolve => { finish = resolve }))
  first.abort()
  for (const state of ['ok','unset','down'] as const) {
    const r = await searchMeaning('新的描述', '能聽的', [], true, new AbortController().signal, async url => {
      assert.match(url, /search\/meaning\?.*audio=1/)
      return { state, hits:[] }
    })
    assert.equal(r.state,state)
  }
  finish({ state:'ok', hits:[] })
  await assert.rejects(old, { name:'AbortError' })
  const hit = { id:'1', ch:0, title:'', chapterTitle:'', before:'', match:'', after:'段落', off:0, frac:0, sec:null }
  const other = [{ ...hit, ch:1 }, { ...hit, id:'2' }]
  assert.deepEqual(distinctPassages([hit,...other], [hit]), other)
  assert.deepEqual(distinctPassages([hit], []), [hit])
})

test('離線不是找不到，建索引與截斷都說明', () => {
  assert.equal(searchError(true), '沒有網路，內文搜不到；書名還是可以找')
  assert.match(status({ hits: [] }), /找不到/)
  assert.match(status({ hits: [], indexing: true, more: true }), /索引還在建.*加字縮小範圍/)
})

test('查看中與訪客都不能存，正式閱讀才允許', () => {
  assert.equal(canSave(false, true), false)
  assert.equal(canSave(true, false), false)
  assert.equal(canSave(false, false), true)
})

test('篩選隨請求送出，手機空清單不查整個書庫', async () => {
  const urls: URLSearchParams[] = []
  const run = (tab: string, ids: string[] = []) => searchText('臺灣 %', tab, ids, true, new AbortController().signal, async url => {
    urls.push(new URL(url, 'https://localhost').searchParams)
    return { hits: [] }
  })
  await run('手機裡')
  assert.equal(urls.length, 0)
  await run('能聽的')
  await run('來源 & 甲')
  await run('手機裡', Array.from({ length: 301 }, (_, i) => String(i)))
  assert.equal(urls[0].get('audio'), '1')
  assert.equal(urls[1].get('source'), '來源 & 甲')
  assert.equal(urls[2].get('ids')?.split(',').length, 300)
  assert.equal(urls[3].get('ids'), '300')
  for (const url of urls) {
    assert.equal(url.get('q'), '臺灣 %')
    assert.equal(url.get('s2t'), '1')
  }
})
