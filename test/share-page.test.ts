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
  const html = `<p><a href='https://news.example.com/x'>單引號</a> <a href="https://&#110;ews.example.com/z">數字寫法</a> <a href="//news.example.com/w">省略開頭</a> <a href="https://news.example.com./v">結尾點</a> <a href="https://[bad">壞網址</a> <a href='https://ok.example.com/&#117;nsubscribe'>換字</a> <a href="https://ok.example.com/keep">留著</a></p>`
  const out = stripPersonalLinks(html, ['news.example.com'])
  assert.equal(out.match(/<a /g)?.length, 1, out)
  assert.ok(out.includes('href="https://ok.example.com/keep"'))
  for (const t of ['單引號', '數字寫法', '省略開頭', '換字', '結尾點', '壞網址']) assert.ok(out.includes(t))
  // 沒引號的屬性解析不了：整篇只剩純文字，連結一個都不留
  const bare = stripPersonalLinks('<p><a href=https://news.example.com/y>沒引號</a> <a href="https://ok.example.com/">留</a></p>', ['news.example.com'])
  assert.ok(!bare.includes('<a ') && !bare.includes('news.example.com') && bare.includes('沒引號'), bare)
})

test('only real image files count as article images, whatever the quoting', () => {
  const html = `<p><img src="/api/img/map.json"><img src='/api/img/a.png'><img src='/api/img/b.webp'><img src="/api/img/c.PNG"></p>`
  assert.deepEqual(shareImages(html), new Set(['a.png', 'b.webp', 'c.PNG']))
  // 沒引號解析不了：一張圖都不給
  assert.deepEqual(shareImages('<p><img src=/api/img/a.png></p>'), new Set())
  const out = page(html)
  assert.ok(!out.includes('/api/'), out)
  assert.ok(out.includes(`src="/s/${code}/img/a.png"`) && out.includes(`src="/s/${code}/img/b.webp"`))
})

test('attribute values cannot smuggle a fake src or href', () => {
  const html = `<p><img alt="x src=/api/img/a.png" src="https://cdn.example.com/t.png" onerror="alert(1)"><a title=" href=https://ok.example.com/" href="https://news.example.com/p">藏網址</a></p>`
  const out = page(html, { stripDomains: ['news.example.com'] })
  const body = article(out)
  assert.ok(!body.includes('onerror'), body)
  assert.ok(!body.includes('news.example.com'), body)
  assert.ok(body.includes('藏網址'))
  assert.ok(!body.includes(`/s/${code}/img/a.png`), body)
  assert.ok(body.includes('查看原圖'))
  assert.deepEqual(shareImages(html), new Set())
  assert.ok(!stripPersonalLinks(html, ['news.example.com']).includes('news.example.com'))
})

test('unparseable article falls back to plain text only', () => {
  const html = '<p>第一段<a href="https://news.example.com/x">連結</a></p><div><span/>第二段<img src="/api/img/a.png"></div>'
  const out = article(page(html, { stripDomains: ['news.example.com'], marks: [{ start: 0, end: 2, note: '祕密備註' }], notes: true }))
  assert.ok(out.includes('第一段') && out.includes('第二段'))
  assert.ok(!/<(a|img|mark|span)\b/.test(out), out)
  assert.ok(!out.includes('祕密備註'))
  assert.deepEqual(shareImages(html), new Set())
})

test('only http and https links survive, whatever the encoding', () => {
  const html = `<p><a href="&#106;avascript:alert(1)">甲</a><a href="java&#x09;script:alert(1)">乙</a><a href="data:text/html,x">丙</a><a href="mailto:a@ok.example.com">丁</a><a href="#sec">戊</a><a href="https://ok.example.com/">己</a></p>`
  const body = article(page(html))
  assert.equal(body.match(/<a /g)?.length, 1, body)
  assert.ok(!/javascript|data:|mailto/i.test(body), body)
  assert.ok(body.includes('甲乙丙丁戊'))
})

test('dangerous tags and attributes are dropped even if they reach sharePage', () => {
  const html = `<p onclick="x()" style="color:red">文<script>alert(1)</script><style>body{display:none}</style><iframe src="https://ok.example.com"></iframe><img src="/api/img/a.png" onerror="x()" srcset="https://ok.example.com/b.png 2x"></p>`
  const body = article(page(html))
  assert.ok(!/onclick|onerror|<script|<style|<iframe|srcset|style=/i.test(body), body)
  assert.ok(body.includes(`src="/s/${code}/img/a.png"`))
})

test('fallback sends no tags at all', () => {
  for (const html of ['<span/><style>body{display:none}</style><p>hi</p>', '<span/></article><div id="spoof">fake</div>']) {
    const body = article(page(html))
    assert.ok(!/<(?!\/?p>)/.test(body), body)
    assert.ok(!body.includes('display:none'))
  }
  const simp = article(page('<span/><p>简体内存</p>', { s2t: true }))
  assert.ok(simp.includes('記憶體') && !simp.includes('内存'), simp)
})

test('personal link words in simplified Chinese and view-in-browser variants', () => {
  for (const [label, html] of [
    ['簡體', '<a href="https://x.example.com/optout?id=42">取消订阅</a>'],
    ['簡體退订', '<a href="https://x.example.com/o">点此退订</a>'],
    ['換行', '<a href="https://x.example.com/v">View in\nbrowser</a>'],
    ['nbsp', '<a href="https://x.example.com/v">View&nbsp;in&nbsp;browser</a>'],
    ['網址連字號', '<a href="https://x.example.com/view-in-browser">看</a>'],
    ['底線', '<a href="https://x.example.com/view_in_browser">看</a>'],
  ]) {
    assert.ok(!stripPersonalLinks(`<p>${html}</p>`, []).includes('<a '), label)
    assert.ok(!article(page(`<p>${html}</p>`, { s2t: true })).includes('<a '), label)
  }
})

test('recipient domain anywhere in the address removes the link', () => {
  const html = `<p><a href="https://click.tracker.example.org/r?email=fred@news.example.com">追蹤</a><a href="https://click.tracker.example.org/r?e=fred%40NEWS.example.com">大寫</a><a title="a>b" href="https://news.example.com/x">尖括號</a><a href="https://ok.example.com/p">留著</a></p>`
  const body = article(page(html, { stripDomains: ['news.example.com'] }))
  assert.equal(body.match(/<a /g)?.length, 1, body)
  assert.ok(!/news\.example\.com/i.test(body), body)
  assert.ok(body.includes('href="https://ok.example.com/p"'))
  assert.ok(body.includes('追蹤') && body.includes('尖括號'))
})

test('image inside a link does not nest links; marks skip ui text', () => {
  const html = '<p><a href="https://ok.example.com/post"><img src="https://cdn.example.com/p.png"></a>前文<span data-ui="">介面</span>後文</p>'
  const body = article(page(html, { marks: [{ start: 0, end: 4, note: null }] }))
  assert.ok(!/<a [^>]*>[^<]*<a /.test(body), body)
  assert.ok(body.includes('〔圖片〕'))
  assert.ok(body.includes('<span data-ui="">介面</span>'), body)
  const nested = article(page('<p><a href="https://ok.example.com/a">外<a href="https://ok.example.com/b">內</a></a></p>'))
  assert.equal(nested.match(/<a /g)?.length, 1, nested)
  assert.ok(nested.includes('外內'))
})

test('header skips the title when the article already opens with it', () => {
  const same = page('<h1 id="sec-1">標 題</h1><p>內文</p>')
  assert.equal(same.match(/標 ?題<\/h1>/g)?.length, 1, same)
  assert.ok(same.includes('<p>作者</p>'))
  assert.ok(!page('<h1>標題</h1>', { author: null }).includes('<header>'))
  const later = page('<p>前言</p><h1>標題</h1>')
  assert.equal(later.match(/標題<\/h1>/g)?.length, 2)
  const simp = page('<h2>简体标题</h2><p>x</p>', { title: '简体标题', s2t: true })
  assert.equal(simp.match(/簡體標題<\/h/g)?.length, 1, simp)
})

test('notes do not look like links', () => {
  const css = page('<p>x</p>').match(/\.note\{([^}]*)\}/)![1]
  assert.ok(!/border-bottom|underline|var\(--blue\)/.test(css), css)
})

test('percent-encoded recipient domain or words still remove the link', () => {
  const html = `<p><a href="https://t.example.org/r?e=fred%40news%2Eexample%2Ecom">一</a><a href="https://t.example.org/r?u=https%253A%252F%252Fnews.example.com%252Fx">二</a><a href="https://t.example.org/%75nsubscribe">三</a><a href="https://ok.example.com/p">留</a></p>`
  const body = article(page(html, { stripDomains: ['news.example.com'] }))
  assert.equal(body.match(/<a /g)?.length, 1, body)
  assert.ok(body.includes('href="https://ok.example.com/p"'))
})

test('external image whose address is personal is dropped, not linked', () => {
  const html = `<p>前<img src="https://t.example.org/open.png?u=fred%40news.example.com">中<img src="https://t.example.org/unsubscribe.gif">後<img src="https://cdn.example.com/ok.png"></p>`
  const body = article(page(html, { stripDomains: ['news.example.com'] }))
  assert.ok(!/news|unsubscribe/i.test(body), body)
  assert.equal(body.match(/查看原圖/g)?.length, 1)
  assert.ok(!/news|unsubscribe/i.test(stripPersonalLinks(html, ['news.example.com'])))
})

test('broken or deeply nested percent-encoding cannot hide the recipient domain', () => {
  let deep = 'news.example.com'
  for (let i = 0; i < 8; i++) deep = encodeURIComponent(deep).replace(/\./g, '%2E')
  const html = `<p><a href="https://t.example.org/r?bad=%ZZ&amp;e=fred%40news%2Eexample%2Ecom">壞碼</a><a href="https://t.example.org/r?e=${deep}">八層</a><img src="https://t.example.org/o.png?x=%E0%A4%A&amp;e=news%2Eexample%2Ecom"><a href="https://ok.example.com/a?q=%ZZ">留</a></p>`
  const body = article(page(html, { stripDomains: ['news.example.com'] }))
  assert.equal(body.match(/<a /g)?.length, 1, body)
  assert.ok(body.includes('壞碼') && body.includes('八層'))
  assert.ok(!/news%2Eexample|o\.png/i.test(body), body)
  let huge = 'ok.example.com'
  for (let i = 0; i < 25; i++) huge = encodeURIComponent(huge).replace(/\./g, '%2E')
  const capped = article(page(`<p><a href="https://t.example.org/r?e=${huge}">太多層</a><a href="https://t.example.org/r?bad=%ZZ&amp;w=%E9%80%80%E8%A8%82">中文</a></p>`))
  assert.ok(!capped.includes('<a '), capped)
})
