import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Converter } from 'opencc-js'
import { htmlMarkIndex, parseHtmlTree } from '../server/marks.ts'
import { indexWords } from '../shared/mark-index.ts'
import { notFoundPage, shareImages, sharePage, stripPersonalLinks } from '../server/share-page.ts'

const code = 'C'.repeat(22)
const page = (html: string, o: Partial<Parameters<typeof sharePage>[0]> = {}) =>
  sharePage({ code, title: '標題', author: '作者', html, marks: null, notes: false, s2t: false, ...o })
const article = (out: string) => out.match(/<article>([\s\S]*)<\/article>/)![1]
const at = (html: string, quote: string, convert?: (s: string) => string) => {
  const start = htmlMarkIndex(html, convert).T.indexOf(indexWords(quote))
  assert.ok(start >= 0, quote)
  return { start, end: start + indexWords(quote).length }
}

test('highlights across inline tags', () => {
  const html = '<p>甲乙<strong>丙丁</strong>戊</p>'
  // 計畫原寫 end:4，只蓋到「乙丙丁」；要跨出 <strong> 到「戊」是 end:5
  const out = page(html, { marks: [{ start: 1, end: 5, note: null }] })
  assert.ok(out.includes('乙</mark>'))
  assert.ok(out.includes('<strong><mark>丙丁</mark></strong><mark>戊</mark></p>'))
  assert.ok(page(html, { marks: [{ start: 1, end: 4, note: null }] }).includes('<strong><mark>丙丁</mark></strong>戊'))
  assert.ok(out.includes('<p>甲<mark>'))
  assert.doesNotThrow(() => parseHtmlTree(article(out)))
})

test('escapes note text', () => {
  const html = '<p>甲乙丙</p>'
  const out = page(html, { marks: [{ start: 0, end: 2, note: '<script>x</script>"' }], notes: true })
  assert.ok(out.includes('&lt;script&gt;'))
  assert.ok(!out.includes('<script'))
  assert.ok(out.includes('&quot;'))
  assert.ok(/乙<\/mark><span class="note">備註：/.test(out))
})

test('no notes when notes off', () => {
  const out = page('<p>甲乙丙</p>', { marks: [{ start: 0, end: 2, note: '祕密備註' }], notes: false })
  assert.ok(!out.includes('祕密備註'))
  assert.ok(out.includes('<mark'))
})

test('no marks when marks null', () => {
  const out = page('<p>甲乙丙</p>', { marks: null, notes: true })
  assert.ok(!out.includes('<mark'))
  assert.ok(!out.includes('class="note"'))
})

test('s2t converts text and keeps positions', () => {
  const html = '<p>简体内存</p>'
  const convert = Converter({ from: 'cn', to: 'twp' })
  const out = page(html, { s2t: true, marks: [{ ...at(html, '記憶體', convert), note: null }] })
  assert.ok(out.includes('<mark>記憶體</mark>'))
  assert.ok(!out.includes('内存'))
})

test('strips personal links', () => {
  const html = '<p><a href="https://x.example.com/unsubscribe?u=1">退訂</a> <a href="https://sub.NEWS.example.com/p">看全文</a> <a href="https://ok.example.com" target="_blank" rel="noopener">正常</a> <a href="https://ok.example.com/a">Manage your PREFERENCES</a></p>'
  const out = stripPersonalLinks(html, ['News.Example.com'])
  assert.ok(!out.includes('unsubscribe'))
  assert.ok(!out.includes('news.example.com') && !out.includes('NEWS.example.com'))
  assert.ok(out.includes('退訂') && out.includes('看全文') && out.includes('Manage your PREFERENCES'))
  assert.ok(out.includes('<a href="https://ok.example.com" target="_blank" rel="noopener">正常</a>'))
  assert.equal(out.match(/<a /g)?.length, 1)
  // 拿掉連結不會動到劃線位置
  assert.equal(htmlMarkIndex(out).T, htmlMarkIndex(html).T)
})

test('external image becomes link without moving marks', () => {
  const html = '<p>前文</p><p><img src="https://cdn.example.com/a.png" alt="圖"></p><p>後文要劃線</p>'
  const out = page(html, { marks: [{ ...at(html, '後文要劃線'), note: null }] })
  assert.ok(out.includes('查看原圖'))
  assert.ok(out.includes('rel="noreferrer noopener"'))
  assert.ok(out.includes('href="https://cdn.example.com/a.png"'))
  assert.ok(!out.includes('<img src="https://'))
  assert.ok(out.includes('<mark>後文要劃線</mark>'))
})

test('local image rewritten', () => {
  const html = '<p><img src="/api/img/a%20b.png" loading="lazy"></p>'
  const out = page(html)
  assert.ok(out.includes(`src="/s/${code}/img/a%20b.png"`))
  assert.ok(!out.includes('/api/'))
  assert.deepEqual(shareImages(html), new Set(['a b.png']))
})

test('robots meta and no script', () => {
  const out = page('<p>內文</p>')
  assert.ok(out.includes('<meta name="robots" content="noindex, nofollow, noarchive">'))
  assert.ok(!out.includes('<script'))
  assert.ok(out.includes('由並讀分享'))
  const missing = notFoundPage()
  assert.ok(missing.includes('這個分享已關閉或不存在'))
  assert.ok(missing.includes('<meta name="robots" content="noindex, nofollow, noarchive">'))
})

test('title and author are escaped', () => {
  const out = page('<p>x</p>', { title: '<b>標</b>', author: 'A&B' })
  assert.ok(out.includes('&lt;b&gt;標&lt;/b&gt;'))
  assert.ok(out.includes('A&amp;B'))
})

test('overlapping marks and attributes survive', () => {
  const html = '<p>一二<a href="https://ok.example.com/?a=1&amp;b=2">三四</a>五六</p>'
  const out = page(html, { marks: [{ start: 0, end: 3, note: '甲註' }, { start: 2, end: 5, note: '乙註' }], notes: true })
  assert.ok(out.includes('href="https://ok.example.com/?a=1&amp;b=2"'))
  assert.equal(out.match(/class="note"/g)?.length, 2)
  assert.doesNotThrow(() => parseHtmlTree(article(out)))
  assert.equal(htmlMarkIndex(article(out).replace(/<span class="note">[\s\S]*?<\/span>/g, '')).T, htmlMarkIndex(html).T)
})

test('strips personal links whatever the quoting or encoding', () => {
  const html = `<p><a href='https://news.example.com/x'>單引號</a> <a href=https://news.example.com/y>沒引號</a> <a href="https://&#110;ews.example.com/z">數字寫法</a> <a href="//news.example.com/w">省略開頭</a> <a href="https://news.example.com./v">結尾點</a> <a href="https://[bad">壞網址</a> <a href='https://ok.example.com/&#117;nsubscribe'>換字</a> <a href="https://ok.example.com/keep">留著</a></p>`
  const out = stripPersonalLinks(html, ['news.example.com'])
  assert.equal(out.match(/<a /g)?.length, 1, out)
  assert.ok(out.includes('href="https://ok.example.com/keep"'))
  for (const t of ['單引號', '沒引號', '數字寫法', '省略開頭', '換字', '結尾點', '壞網址']) assert.ok(out.includes(t))
})

test('only real image files count as article images, whatever the quoting', () => {
  const html = `<p><img src="/api/img/map.json"><img src='/api/img/a.png'><img src=/api/img/b.webp><img src="/api/img/c.PNG"></p>`
  assert.deepEqual(shareImages(html), new Set(['a.png', 'b.webp', 'c.PNG']))
  const out = page(html)
  assert.ok(!out.includes('/api/'), out)
  assert.ok(out.includes(`src="/s/${code}/img/a.png"`) && out.includes(`src="/s/${code}/img/b.webp"`))
})
