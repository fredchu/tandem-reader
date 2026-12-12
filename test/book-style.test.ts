import { test } from 'node:test'
import assert from 'node:assert/strict'
import { scopeCss, BOOK_STYLE_GATE } from '../server/epub.ts'

const id = (u: string) => u
const G = BOOK_STYLE_GATE
// 把輸出切成「選擇器 → 宣告」，方便查某條宣告落在哪
const rules = (css: string) => [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({ sel: m[1].trim(), body: m[2] }))
const declsOf = (css: string, sel: string) => rules(css).filter((r) => r.sel === sel).map((r) => r.body).join(';')

// pandoc 3.12 預設 epub.css 的開頭（12/12 日報實際內容）加上 body 留白
const pandoc = `html {
  color-scheme: light dark;
}
html {
  line-height: 1.2;
  font-family: Georgia, serif;
  color: light-dark(#1a1a1a, #cfcfc2);
  background-color: light-dark(transparent, #232629);
}
body { margin: 0 5%; text-align: justify; font-size: 1.1em; max-width: 36em; }
.sourceCode { background-color: transparent; }`

test('最外層：留白、底色、字色、字級、行高、color-scheme 只在「照書本」時生效', () => {
  const out = scopeCss(pandoc, '.bk', id)
  const plain = declsOf(out, '.bk')
  for (const p of ['color-scheme', 'background', 'line-height', 'color:', 'margin', 'font-size', 'max-width']) assert.ok(!plain.includes(p), `${p} 不該無條件套用：${plain}`)
  const gated = declsOf(out, `${G} .bk`)
  for (const p of ['color-scheme: light dark', 'light-dark(transparent, #232629)', 'line-height: 1.2', 'margin: 0 5%', 'font-size: 1.1em', 'max-width: 36em']) assert.ok(gated.includes(p), `${p} 應該在開關裡：${gated}`)
})

test('最外層：Tandem 有「照書本」選項或排版必需的屬性照舊套用', () => {
  const out = scopeCss(`html{font-family:Georgia}:root{--immersive-translate-theme-grey-textColor:#2f4f4f}body{text-align:justify;-epub-writing-mode:vertical-rl;text-indent:2em;direction:ltr;orphans:2}`, '.bk', id)
  const plain = declsOf(out, '.bk')
  for (const p of ['font-family:Georgia', '--immersive-translate-theme-grey-textColor:#2f4f4f', 'text-align:justify', 'writing-mode:vertical-rl', 'text-indent:2em', 'direction:ltr', 'orphans:2']) assert.ok(plain.includes(p), `${p} 應照舊：${plain}`)
  assert.equal(declsOf(out, `${G} .bk`), '')
})

test('裡層：寫死的字級與行高只在「照書本」時生效，相對單位照舊', () => {
  const out = scopeCss(`p{font-size:12px;line-height:18pt;margin:0}h1{font-size:1.5em;line-height:1.3}.x{font:bold 10pt/1.2 serif}`, '.bk', id)
  assert.equal(declsOf(out, '.bk p'), 'margin:0')
  assert.equal(declsOf(out, `${G} .bk p`), 'font-size:12px;line-height:18pt')
  assert.equal(declsOf(out, '.bk h1'), 'font-size:1.5em;line-height:1.3')
  assert.equal(declsOf(out, `${G} .bk .x`), 'font:bold 10pt/1.2 serif')
  // 內層元素的底色不受影響
  assert.match(scopeCss(pandoc, '.bk', id), /\.bk \.sourceCode\{ background-color: transparent; \}/)
})

test('開關用 :where()，打開時特異度跟原書一樣', () => {
  assert.equal(G, ":where([data-bookstyle='on'])")
})

test('混合選擇器：裡層元素的底色照舊套，data: 網址裡的分號不切斷', () => {
  const out = scopeCss(`body, p { background: url(data:image/png;base64,AAA=) no-repeat; margin: 0 }`, '.bk', id)
  assert.equal(declsOf(out, '.bk'), '')
  assert.equal(declsOf(out, `${G} .bk`), ' background: url(data:image/png;base64,AAA=) no-repeat; margin: 0 ')
  assert.equal(declsOf(out, '.bk p'), ' background: url(data:image/png;base64,AAA=) no-repeat; margin: 0 ')
})

test('@media 裡的規則也照同樣方式拆', () => {
  const out = scopeCss(`@media (min-width: 30em){ body{margin:0 10%} p{font-size:14px} }`, '.bk', id)
  assert.ok(out.startsWith('@media (min-width: 30em){'))
  assert.ok(out.includes(`${G} .bk{margin:0 10%}`))
  assert.ok(out.includes(`${G} .bk p{font-size:14px}`))
})

test('沒有要拆的宣告時，規則完全不變', () => {
  assert.equal(scopeCss('p{background:red;color:blue}', '.bk', id), '.bk p{background:red;color:blue}')
})
