import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { addHeadingIds, renderMd } from '../server/md.ts'

test('有 h2/h3 時只取二、三級標題，依文件順序編號', () => {
  const html = renderMd('# 文章\n\n## 第一節\n\n#### 不收\n\n### 小節\n\n## 第二節', null)
  assert.deepEqual(addHeadingIds(html).subs, [
    { title: '第一節', id: 'sec-1' },
    { title: '小節', id: 'sec-2' },
    { title: '第二節', id: 'sec-3' },
  ])
  assert.match(html, /<h1>文章<\/h1>/)
  assert.match(html, /<h4>不收<\/h4>/)
  assert.match(html, /<h2 id="sec-1">第一節<\/h2>/)
  assert.match(html, /<h3 id="sec-2">小節<\/h3>/)
})

test('沒有 h2/h3 時，兩個 h1 才形成小節', () => {
  const { html, subs } = addHeadingIds(renderMd('# 第一段\n\n# 第二段', null))
  assert.deepEqual(subs, [{ title: '第一段', id: 'sec-1' }, { title: '第二段', id: 'sec-2' }])
  assert.match(html, /<h1 id="sec-2">第二段<\/h1>/)
})

test('單一 h1 不形成小節', () => {
  assert.deepEqual(addHeadingIds('<h1>文章</h1><p>內容</p>'), {
    html: '<h1>文章</h1><p>內容</p>', subs: [],
  })
})

test('小節標題移除行內標籤並解碼實體', () => {
  const { subs } = addHeadingIds(renderMd('## **粗體** &amp; <em>斜體</em> &#x4E2D; &#25991; &lt;字&gt;', null))
  assert.deepEqual(subs, [{ title: '粗體 & 斜體 中 文 <字>', id: 'sec-1' }])
})

test('既有 id 保留，重複處理不改變錨點且避開衝突', () => {
  const original = '<h2 id="sec-1">既有</h2><h3>新增</h3><h2 id=custom>自訂</h2>'
  const result = addHeadingIds(original)
  assert.deepEqual(result.subs, [
    { title: '既有', id: 'sec-1' }, { title: '新增', id: 'sec-2' }, { title: '自訂', id: 'custom' },
  ])
  assert.match(result.html, /<h2 id=custom>自訂<\/h2>/)
  assert.deepEqual(addHeadingIds(result.html), result)
})

test('圖片網址改寫不影響小節 id', () => {
  const body = '## 開始\n\n![圖](https://example.com/image.jpg)\n\n### 後續'
  const plain = addHeadingIds(renderMd(body, null)).subs
  const dir = mkdtempSync(join(tmpdir(), 'md-toc-'))
  try {
    writeFileSync(join(dir, 'map.json'), JSON.stringify({ 'https://example.com/image.jpg': 'local.jpg' }))
    const html = renderMd(body, dir)
    assert.match(html, /src="\/api\/img\/local.jpg"/)
    assert.deepEqual(addHeadingIds(html).subs, plain)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('註解裡的標題、只有圖片的標題不進目錄；內文的 id= 不影響編號', () => {
  const html = renderMd('<!-- <h2>草稿</h2> -->\n\n## ![](https://example.com/b.jpg)\n\n## 第一節\n\n內文寫著 id=sec-1 這種字\n\n## 第二節', null)
  assert.deepEqual(addHeadingIds(html).subs, [{ title: '第一節', id: 'sec-1' }, { title: '第二節', id: 'sec-2' }])
  assert.doesNotMatch(html, /草稿/)
})

// 50ab4e1 的漏洞：引號裡的 <h2> 被加上 id="…"，引號提前關掉，裡面的標籤跑出來變成真的標籤
test('引號裡的標題被加編號後，跑出來的標籤也要被清掉', () => {
  const cases = [
    '<p title="<h2 a><b onmouseover=alert(1)>hi</b></h2>">t</p>\n\n## 節',
    '<img src="https://example.com/a.jpg" o<!-- -->nerror=alert(1)>',
  ]
  for (const src of cases) {
    for (const tag of renderMd(src, null).match(/<[a-z][^>]*>/gi) ?? []) assert.doesNotMatch(tag, /\son\w+\s*=/i, tag)
  }
})
