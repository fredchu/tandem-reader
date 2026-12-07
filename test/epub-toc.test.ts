import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseNavToc, parseNcxToc, anchorId, sanitizeDoc } from '../server/epub.ts'

test('nav 每檔一筆維持章名，不產生小節', () => {
  const toc = parseNavToc('<nav epub:type="toc"><a href="Text/one.xhtml"> 第一章 &amp; 開始 </a><a href="Text/two.xhtml"><b>第二章</b></a></nav>', 'OPS/nav.xhtml')
  assert.deepEqual([...toc], [
    ['OPS/Text/one.xhtml', { title: '第一章 & 開始' }],
    ['OPS/Text/two.xhtml', { title: '第二章' }],
  ])
})

test('nav 單檔巢狀小節依文件順序保留', () => {
  const toc = parseNavToc(`<nav epub:type="toc"><ol><li><a href="Text/../book%20one.xhtml">全書</a><ol>
    <li><a href="book%20one.xhtml#first">第一節</a></li>
    <li><a href='book%20one.xhtml#second'><span>第二節</span></a></li>
  </ol></li></ol></nav>`, 'OPS/nav.xhtml')
  assert.deepEqual([...toc], [['OPS/book one.xhtml', { title: '全書', subs: [
    { title: '第一節', frag: 'first' }, { title: '第二節', frag: 'second' },
  ] }]])
})

test('nav 首筆帶錨點仍當章名，不重複為小節', () => {
  const toc = parseNavToc('<a href="book.xhtml#start">章名</a><a href="book.xhtml">另一章名</a><a href="book.xhtml#next">小節</a>', 'nav.xhtml')
  assert.deepEqual(toc.get('book.xhtml'), { title: '章名', subs: [{ title: '小節', frag: 'next' }] })
})

test('ncx 首筆為章名，巢狀小節依序保留', () => {
  const toc = parseNcxToc(`<ncx><navMap><navPoint><navLabel><text>章名</text></navLabel><content src="book.xhtml#start"/>
    <navPoint><navLabel><text>第一節</text></navLabel><content src="book.xhtml#one"/></navPoint>
    <navPoint><navLabel><text>第二節</text></navLabel><content src="book.xhtml#two"/></navPoint>
  </navPoint><navPoint><navLabel><text>下一章</text></navLabel><content src="next.xhtml"/></navPoint></navMap></ncx>`, 'OPS/toc.ncx')
  assert.deepEqual([...toc], [
    ['OPS/book.xhtml', { title: '章名', subs: [{ title: '第一節', frag: 'one' }, { title: '第二節', frag: 'two' }] }],
    ['OPS/next.xhtml', { title: '下一章' }],
  ])
})

test('小節錨點與內文產生的 id 一致', () => {
  const href = 'OPS/Text/book.xhtml'
  const entry = parseNavToc('<a href="Text/book.xhtml">章名</a><a href="Text/book.xhtml#section-2">小節</a>', 'OPS/nav.xhtml').get(href)!
  const id = anchorId(href, entry.subs![0].frag)
  const doc = sanitizeDoc('<body><h2 id="section-2">小節</h2></body>', href, (p) => p, () => 0)
  assert.ok(doc.html.includes(`id="${id}"`))
})
