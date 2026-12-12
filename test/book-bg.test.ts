import { test } from 'node:test'
import assert from 'node:assert/strict'
import { scopeCss, BOOK_BG_GATE } from '../server/epub.ts'

const id = (u: string) => u
// pandoc 3.12 預設 epub.css 的開頭（12/12 日報實際內容）
const pandoc = `html {
  color-scheme: light dark;
}
html {
  line-height: 1.2;
  color: light-dark(#1a1a1a, #cfcfc2);
  background-color: light-dark(transparent, #232629);
}
.sourceCode { background-color: transparent; }`

test('最外層的 color-scheme 與底色只在開關打開時生效', () => {
  const out = scopeCss(pandoc, '.bk', id)
  // 不帶開關的 .bk 規則裡不能有底色和 color-scheme
  for (const m of out.matchAll(/(^|\})([^{}]*)\{([^}]*)\}/g)) {
    const sel = m[2].trim()
    if (sel === '.bk') assert.doesNotMatch(m[3], /color-scheme|background/)
  }
  assert.ok(out.includes(`${BOOK_BG_GATE} .bk{\n  color-scheme: light dark`))
  assert.match(out, new RegExp(`\\[data-bookbg='on'\\] \\.bk\\{\\s*background-color: light-dark\\(transparent, #232629\\)`))
  // 其他屬性照舊
  assert.match(out, /\.bk\{[^}]*color: light-dark\(#1a1a1a, #cfcfc2\)/)
  assert.match(out, /\.bk\{[^}]*line-height: 1\.2/)
  // 內層元素的底色不受影響
  assert.match(out, /\.bk \.sourceCode\{ background-color: transparent; \}/)
})

test('混合選擇器：內層元素的底色照舊套，data: 網址裡的分號不切斷', () => {
  const css = `body, p { background: url(data:image/png;base64,AAA=) no-repeat; margin: 0 }`
  const out = scopeCss(css, '.bk', id)
  assert.match(out, /^\.bk,\.bk p\{ margin: 0 \}/)
  assert.ok(out.includes(`${BOOK_BG_GATE} .bk{ background: url(data:image/png;base64,AAA=) no-repeat}`))
  assert.ok(out.includes(`.bk p{ background: url(data:image/png;base64,AAA=) no-repeat}`))
})

test('沒有最外層選擇器的規則完全不變', () => {
  assert.equal(scopeCss('p{background:red;color:blue}', '.bk', id), '.bk p{background:red;color:blue}')
})
