import { test } from 'node:test'
import assert from 'node:assert/strict'
import { norm, parseVtt, coarseAlign, isSimplified, titleKey } from '../shared/text.ts'
import { scopeCss, sanitizeDoc, docText } from '../server/epub.ts'

test('norm 只留字和數字、轉小寫', () => {
  assert.equal(norm('Hello, 世界！ 2026'), 'hello世界2026')
})

test('parseVtt 讀時間與文字', () => {
  const cues = parseVtt('WEBVTT\n\n00:00:01.000 --> 00:00:02.500\n第一段\n\n01:02.000 --> 01:03.000\n第二段\n')
  assert.equal(cues.length, 2)
  assert.equal(cues[0].start, 1)
  assert.equal(cues[1].start, 62)
  assert.equal(cues[1].text, '第二段')
})

test('coarseAlign 把每段聲音分到正確的章', () => {
  const cues = [{ text: '學而時習之' }, { text: '不亦說乎' }, { text: '為政以德' }, { text: '譬如北辰' }].map((c, i) => ({ ...c, start: i, end: i + 1 }))
  const { ranges, rate } = coarseAlign(cues, ['學而時習之，不亦說乎？', '為政以德，譬如北辰。'])
  assert.deepEqual(ranges, [
    [0, 2],
    [2, 4],
  ])
  assert.equal(rate, 1)
})

test('isSimplified 分得出簡繁', () => {
  const simp = '这是我们说的时候会对发现国家的问题进行研究，'.repeat(3)
  const trad = '這是我們說的時候會對發現國家的問題進行研究，'.repeat(3)
  assert.equal(isSimplified(simp), true)
  assert.equal(isSimplified(trad), false)
})

test('titleKey 拿掉合成引擎字尾', () => {
  assert.equal(titleKey('創新變現 CosyVoice'), titleKey('創新變現'))
})

test('scopeCss 把書的樣式關在範圍裡', () => {
  const out = scopeCss('body{margin:0} p, h1 {color:red} @media (max-width:600px){p{font-size:1em}} @import url(x.css);', '.bk', (u) => u)
  assert.match(out, /\.bk\{margin:0\}/)
  assert.match(out, /\.bk p,\.bk h1\{/)
  assert.match(out, /@media \(max-width:600px\)\{\.bk p\{/)
  assert.doesNotMatch(out, /@import/)
})

test('scopeCss 把舊版直排寫法改成標準名稱', () => {
  assert.match(scopeCss('html{-epub-writing-mode:vertical-rl}', '.bk', (u) => u), /\.bk\{writing-mode:vertical-rl\}/)
})

test('sanitizeDoc 清掉程式碼與危險屬性', () => {
  const html = '<html><body><p onclick="x()">嗨<script>alert(1)</script></p><a href="javascript:evil()">連</a><img src="../img/a.png"/></body></html>'
  const d = sanitizeDoc(html, 'OEBPS/t/c1.xhtml', (p) => `/f/${p}`, () => null)
  assert.doesNotMatch(d.html, /script|onclick|javascript:/i)
  assert.match(d.html, /src="\/f\/OEBPS\/img\/a\.png"/)
})

test('sanitizeDoc 清掉沒關閉的表單、meta、base、外部腳本與各種 javascript 連結', () => {
  const html = `<html><body><svg/onload=alert(1)><a href='javascript:x()'>a</a><a href=javascript:y()>b</a><meta http-equiv="refresh" content="0;url=https://evil.example"><base href="https://evil.example/"><script src="evil.js"><form action=https://evil.example><input name=p></body></html>`
  const d = sanitizeDoc(html, 'OEBPS/c.xhtml', (p) => `/f/${p}`, () => null)
  assert.doesNotMatch(d.html, /onload|javascript:|<meta|<base|<script|<form|evil\.js/i)
})

test('docText 雙語書只取指定語言', () => {
  const h = '<body><div class="w"><p class="src">Hello</p><p class="tgt tgt-zh">你好</p></div></body>'
  assert.equal(docText(h, { only: 'tgt' }).trim(), '你好')
  assert.equal(docText(h, { only: 'src' }).trim(), 'Hello')
})
