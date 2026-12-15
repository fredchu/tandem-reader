import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { createServer } from 'node:net'
import { request } from 'node:http'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import Database from 'better-sqlite3'
import { Converter } from 'opencc-js'
import { htmlMarkIndex } from '../server/marks.ts'
import { indexWords } from '../shared/mark-index.ts'
import { zipFixture } from './fixtures/zip.ts'
import { epubChapter, guardCss, guestBookHtml, guestItem, guestMarks, previewChapter } from '../server/guest.ts'

const convert = Converter({ from: 'cn', to: 'twp' })
const code = 'E'.repeat(22)
const stored = (o: Partial<{ ch: number; start: number; end: number; quote: string; note: string | null; unresolved: boolean }>) =>
  ({ ch: 0, start: 0, end: 0, quote: '', note: null, unresolved: false, ...o })

test('guest epub item: whitelist fields, chapters from meta, titles follow share s2t', () => {
  const meta = JSON.stringify({ simplified: true, chapters: [{ href: 'a.xhtml', title: '第一章 内存', chars: 10, subs: [{ id: 'x', title: '小节 内存' }] }, { href: 'b.xhtml', title: '后记', chars: 3 }], description: '私人簡介' })
  const it = guestItem({ kind: 'epub', title: '书名', author: '作者', lang: 'zh', meta }, { marks: true, notes: false, s2t: true })
  assert.equal(it.kind, 'epub')
  assert.equal(it.realKind, 'epub')
  assert.equal(it.title, '書名')
  assert.deepEqual(it.chapters, [{ title: '第一章 記憶體', chars: 10, subs: [{ title: '小節 記憶體', id: 'x' }] }, { title: '後記', chars: 3 }])
  assert.deepEqual(Object.keys(it).sort(), ['audio', 'author', 'bilingual', 'chapters', 'cover', 'imageBook', 'kind', 'lang', 'progress', 'realKind', 'settings', 'share', 'simplified', 'title'])
  assert.equal(it.audio, null)
  assert.ok(!JSON.stringify(it).includes('a.xhtml'), 'href 不外流')
})

test('guest book html keeps only urls that stay under this share', () => {
  const html = [
    `<p>文字<img src="/s/${code}/file/OPS/a.png"></p>`,
    `<img src='../../../../api/img/q.png'>`,
    `<img src=../../api/img/u.png>`,
    `<img srcset="../../api/img/s.png 1x" src="/s/${code}/file/OPS/b.png">`,
    `<p style="background:url(../../api/img/st.png)">樣式</p>`,
    `<p style="color:red">紅字</p>`,
    `<style>p{background:url(../../api/img/inl.png)}</style>`,
    `<link rel="stylesheet" href="../../api/x.css">`,
    `<table background="../../api/img/bg.png"><tr><td>格</td></tr></table>`,
    `<svg><image href="../../api/img/svg.png"></image><animate attributeName="href" values="../../api/img/an.png"></animate><use href="#x"></use></svg>`,
    `<a href="&#46;&#46;/&#46;&#46;/api/x">實體</a>`,
    `<a href="&#106;avascript:alert(1)">腳本</a>`,
    `<a href="data:text/html,hi">資料</a>`,
    `<a href="https://example.com/out">外連</a>`,
    `<a href="#a-1">錨點</a>`,
    `<a href="mailto:a@example.com">信</a>`,
    `<img src="https://cdn.example.com/x.png">`,
    `<img src="/s/${code}/file/../../../api/img/dot.png">`,
  ].join('')
  const out = guestBookHtml(html, code)
  for (const bad of ['api/', 'srcset', 'background=', '<style', '<link', '<animate', 'javascript', 'data:', 'cdn.example.com', '&#46;']) assert.ok(!out.includes(bad), `${bad}: ${out}`)
  assert.ok(out.includes(`src="/s/${code}/file/OPS/a.png"`))
  assert.ok(out.includes(`src="/s/${code}/file/OPS/b.png"`))
  assert.ok(out.includes('style="color:red"'))
  assert.ok(out.includes('<a href="https://example.com/out" target="_blank" rel="noreferrer noopener">'), out)
  assert.ok(out.includes('href="#a-1"') && out.includes('href="mailto:a@example.com"') && out.includes('href="#x"'))
  // 只動標籤，字一個都不少：劃線位置不用換算
  assert.equal(htmlMarkIndex(out).T, indexWords('文字樣式紅字格實體腳本資料外連錨點信'))
})

test('guest book html: comments, raw-text tags and entities cannot hide a real tag or url', () => {
  const html = [
    `<p>一<!--<a title="--><img src=../../api/img/c.png>">二</p>`,
    `<p>三<xmp><a title="</xmp><img src=../../api/img/x.png>">四</p>`,
    `<p>五<textarea><b title="</textarea><img src=../../api/img/t.png>">六</p>`,
    `<p style="background:url&lpar;../../api/img/lp.png)">七</p>`,
    `<svg><rect fill="url(../../api/img/f.svg#a)"></rect></svg>`,
    `<p title="甲 &amp; 乙 <b>">八</p>`,
    `<img src="/s/${code}/file/OPS/a&period;&period;/b.png">`,
  ].join('')
  const out = guestBookHtml(html, code)
  for (const bad of ['<xmp', '<textarea', '<!--', 'url']) assert.ok(!out.includes(bad), `${bad}: ${out}`)
  // 真的標籤裡沒有任何 src 指到這個分享以外；api/ 只能出現在跳脫過的屬性文字裡
  // 屬性值裡的 > 都跳脫過了，所以 <...> 就是真的標籤
  const tags = (out.match(/<[^>]*>/g) ?? []).map((t) => t.replace(/="[^"]*"/g, '=""'))
  assert.ok(tags.every((t) => !t.includes('api/') && !/\ssrc\s*=\s*[^"\s>]/.test(t)), out)
  assert.ok([...out.matchAll(/\ssrc="([^"]*)"/g)].every((m) => m[1].startsWith(`/s/${code}/`)), out)
  assert.ok(out.includes('title="甲 &amp; 乙 &lt;b&gt;"'), out)
})

test('guest book html: comment markers inside attributes and stray < cannot smuggle a tag', () => {
  const cases: [string, string[]][] = [
    [`<p title="<!--">一</p><img src=../../api/img/a.png><p title="-->">二</p>`, ['一', '二']],
    [`<p data-x="<style>">六</p><img src=../../api/img/c.png><p>七</p>`, ['六', '七']],
    // 引號沒關：瀏覽器把到章尾的東西都當成這個標籤、整個丟掉；這裡也一樣，後面的字不出現
    [`<p>三 < 四 <img src='../../api/img/b.png' a='x>五</p><p>後面</p>`, ['三', '四']],
  ]
  for (const [html, words] of cases) {
    const out = guestBookHtml(html, code)
    noEscape(out)
    for (const w of words) assert.ok(out.includes(w), `${w}: ${out}`)
  }
  assert.ok(!guestBookHtml(cases[2][0], code).includes('後面'))
})

// verifier review-epub.md 的實際攻擊字串：瀏覽器真的打出 /api/ 或拼回危險標籤的那幾個
const realTags = (out: string) => (out.match(/<[^>]*>/g) ?? []).map((t) => t.replace(/="[^"]*"/g, '=""'))
const noEscape = (out: string) => {
  for (const t of realTags(out)) {
    assert.match(t, /^<\/?[a-z][a-z0-9:-]*(\s[a-z_:][a-z0-9_.:-]*="")*\s?\/?>$/i, `標籤要整齊：${t} in ${out}`)
    assert.ok(!/^<\/?(script|style|meta|base|link|embed|object|iframe|form|frame|frameset)\b/i.test(t), `危險標籤：${t} in ${out}`)
  }
  assert.ok([...out.matchAll(/\s(?:src|href|xlink:href|poster)="([^"]*)"/g)].every((m) => m[1].startsWith(`/s/${code}/`) || m[1].startsWith('#') || /^(https?:|mailto:)/.test(m[1])), out)
  // 屬性值裡的 > 都跳脫過了，所以 <...> 就是真的標籤；只看標籤裡面
  for (const t of out.match(/<[^>]*>/g) ?? []) assert.ok(!/\/api/.test(t), `${t} in ${out}`)
}

test('review B1: a stray quote inside an unquoted attribute cannot hide the next attribute', () => {
  for (const html of [
    `<p>第零章</p><img alt=x" src=/api/library?via=unquoted-dquote>`,
    `<img alt=x' src=/api/library>`,
    `<p title=x" style=background-image:url(/api/library)>hi</p>`,
    `<svg><image a=x" href=/api/library /></svg>`,
    `<svg><use a=x" href=/api/library /></svg>`,
  ]) {
    const out = guestBookHtml(html, code)
    noEscape(out)
  }
  // 照瀏覽器的讀法：沒引號的值裡的引號是普通字，後面合法的 src 照留
  assert.ok(guestBookHtml(`<img alt=x" src="/s/${code}/file/OPS/a.png">`, code).includes(`src="/s/${code}/file/OPS/a.png"`))
})

test('review B2: </style x> and an unclosed <style> are removed with their content', () => {
  for (const html of [
    `<p>甲</p><style>.bk{background-image:url(/api/library?via=style-close-attr)}</style x><p>乙</p>`,
    `<p>甲</p><style>body{background-image:url(/api/library?via=style-unclosed)}`,
    `<p>甲</p><STYLE media=x>.a{b:url(/api/x)}</STYLE ><p>乙</p>`,
  ]) {
    const out = guestBookHtml(html, code)
    noEscape(out)
    assert.ok(!out.includes('api'), `${html} → ${out}`)
    assert.ok(out.includes('甲'))
  }
})

test('review B3: comments cannot splice script, meta or embed back together', () => {
  const html = `<p>第四章</p><scr<!--x-->ipt>window.__x=1</scr<!--x-->ipt><me<!--x-->ta http-equiv="refresh" content="0;url=/api/library"><em<!--x-->bed a=x" src=/api/library>`
  const out = guestBookHtml(html, code)
  noEscape(out)
  assert.ok(!/<(script|meta|embed)/i.test(out), out)
  assert.ok(!out.includes('/api/library') || !realTags(out).some((t) => /url|src/.test(t)), out)
})

test('review B4: svg paint attributes cannot smuggle css escapes or functions', () => {
  for (const html of [
    `<svg width="60" height="60"><rect width="60" height="60" fill="\\75 rl(/api/library?via=svg-fill-hex#p)" /></svg>`,
    `<svg width="60" height="60"><rect width="60" height="60" fill="u\\rl(/api/library?via=svg-fill-bs#p)" /></svg>`,
    `<svg width="60" height="60"><rect width="60" height="60" stroke="\\75 rl(/api/library?via=svg-stroke-hex#p)" stroke-width="5" /></svg>`,
    `<svg><rect fill="u&#x5c;rl(/api/library)" stop-color="var(--x)" font-family="\\75" /></svg>`,
  ]) {
    const out = guestBookHtml(html, code)
    noEscape(out)
    assert.ok(!/\\|api|\(/.test(out), `${html} → ${out}`)
  }
  // 外連網址裡的 & 與括號不受影響（網址類另有檢查）
  assert.ok(guestBookHtml('<a href="https://example.com/w/A_(b)?x=1&amp;y=2">外</a>', code).includes('href="https://example.com/w/A_(b)?x=1&amp;y=2"'))
  // 正常的顏色、數字、transform 照留
  const ok = guestBookHtml(`<svg viewBox="0 0 10 10"><g transform="translate(1, 2) scale(0.5)"><rect fill="#ff0000" stroke="currentColor" stroke-width="1.5" opacity="0.4" /><path d="M0 0L10 10" fill="none" /></g></svg>`, code)
  for (const keep of ['fill="#ff0000"', 'stroke="currentColor"', 'stroke-width="1.5"', 'transform="translate(1, 2) scale(0.5)"', 'd="M0 0L10 10"', 'fill="none"', 'viewbox="0 0 10 10"']) assert.ok(ok.includes(keep), `${keep}: ${ok}`)
})

test('transform check runs in linear time on crafted values', () => {
  const t = performance.now()
  const out = guestBookHtml(`<svg><g transform="${'scale(1) '.repeat(40)}!"></g><g transform="${'scale(1) '.repeat(3)}"></g></svg>`, code)
  assert.ok(performance.now() - t < 200, `${Math.round(performance.now() - t)} ms`)
  assert.ok(!out.includes('!'), out)
  assert.ok(out.includes('transform="scale(1) scale(1) scale(1)"'), out)
})

test('review N5: case-folding that changes length does not swallow text after <style>', () => {
  const out = guestBookHtml('İ'.repeat(15) + '<style>.bk{background:url(/api/library)}</style><p>after</p>', code)
  assert.ok(out.includes('<p>after</p>'), out)
  assert.ok(!out.includes('api'), out)
})

test('review N1: out-of-range character references do not break the chapter', () => {
  const out = guestBookHtml('<p title="&#99999999;">第三章合法內容</p><p title="&#x110000;">二</p><p title="&#xD800;">三</p>', code)
  assert.ok(out.includes('第三章合法內容') && out.includes('二') && out.includes('三'))
})

test('allowlist: unknown tags lose the tag but keep their words; known book tags stay', () => {
  const html = `<section class="c"><h2 id="a-1">標題</h2><p>一<ruby>漢<rt>han</rt></ruby><video src="/s/${code}/file/v.mp4">影片字</video><object>物件字</object><custom-x>自訂字</custom-x><template><img src="/s/${code}/file/t.png"></template></p><table><tr><td colspan="2">格</td></tr></table><a role="doc-noteref" epub:type="noteref" href="#a-2">1</a><span data-ch="3">章</span></section>`
  const out = guestBookHtml(html, code)
  for (const keep of ['<section class="c">', '<h2 id="a-1">', '<ruby>', '<rt>', '<td colspan="2">', 'role="doc-noteref"', 'epub:type="noteref"', 'data-ch="3"', '<template>']) assert.ok(out.includes(keep), `${keep}: ${out}`)
  for (const drop of ['<video', '<object', '<custom-x']) assert.ok(!out.includes(drop), `${drop}: ${out}`)
  for (const w of ['影片字', '物件字', '自訂字']) assert.ok(out.includes(w), w)
})

test('guest css drops every url that could leave this share', () => {
  const css = [
    `.a{background:url("/s/${code}/file/OPS/a.png")}`,
    `.b{background:url(../../../../api/img/b.png)}`,
    `.c{background:url( "x)y" )}`,
    `.d{background:\\75 rl(../../api/img/d.png)}`,
    `.e{background:image-set("../../api/img/e.png" 1x)}`,
    `.f{background:url(https://cdn.example.com/f.png)}`,
    `.g{background:url(//evil.example.com/g.png)}`,
    `@import "../../api/x.css";`,
    `.h{content:"\\201C"}`,
  ].join('\n')
  const out = guardCss(css, code)
  for (const bad of ['api/', 'cdn.example.com', 'evil.example.com', 'image-set', '@import', 'x)y']) assert.ok(!out.includes(bad), `${bad}: ${out}`)
  assert.ok(out.includes(`url("/s/${code}/file/OPS/a.png")`))
  assert.ok(out.includes('\\201C'), '非 ASCII 跳脫照留')
})

test('guest epub marks: per chapter, quotes come from the shared text, sorted by chapter', () => {
  const c0 = '<p>前言简体内存很大，后面还有。</p>'
  const c1 = '<p>第二章<img src="x.png">夾圖之後要劃線的字。</p>'
  const chapters = new Map([[0, epubChapter(c0, convert)], [1, epubChapter(c1, convert)]])
  const T0 = htmlMarkIndex(c0).T, T1 = htmlMarkIndex(c1).T
  const k0 = T0.indexOf(indexWords('内存很大')), k1 = T1.indexOf(indexWords('要劃線的字'))
  const rows = [
    stored({ ch: 1, start: k1, end: k1 + 5, quote: '要劃線的字', note: '備註' }),
    stored({ ch: 0, start: k0, end: k0 + 4, quote: '内存很大', note: null }),
    stored({ ch: 2, start: 0, end: 2, quote: '別章', note: null }),
    stored({ ch: 7, start: 0, end: 2, quote: '超出', note: null }),
  ]
  const out = guestMarks(rows, chapters, { marks: true, notes: true, convert })
  assert.deepEqual(out.map((m) => [m.ch, m.quote]), [[0, '記憶體很大'], [1, '要劃線的字']])
  assert.equal(htmlMarkIndex(c0, convert).T.slice(out[0].start, out[0].end), indexWords('記憶體很大'))
  assert.equal(out[1].note, '備註')
  assert.ok(!('note' in out[0]))
})

test('preview chapter: first one with 200 chars, else the longest, none for picture books', () => {
  assert.equal(previewChapter([{ chars: 5 }, { chars: 80 }, { chars: 250 }, { chars: 900 }]), 2)
  assert.equal(previewChapter([{ chars: 5 }, { chars: 120 }, { chars: 80 }]), 1)
  assert.equal(previewChapter([{ chars: 0 }, { chars: 0 }]), null)
  assert.equal(previewChapter([]), null)
})

// ---------- 路由 ----------
const LONG = '这一章是正文，内容够长才会被拿去当预览描述。'.repeat(12)
const svg = '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'
function book() {
  return zipFixture({
    mimetype: 'application/epub+zip',
    'META-INF/container.xml': '<container><rootfiles><rootfile full-path="OPS/book.opf"/></rootfiles></container>',
    'OPS/book.opf': `<package><metadata><title>测试书</title><creator>作者</creator><language>zh</language></metadata><manifest>
<item id="c0" href="c0.xhtml" media-type="application/xhtml+xml"/>
<item id="c1" href="c1.xhtml" media-type="application/xhtml+xml"/>
<item id="c2" href="c2.xhtml" media-type="application/xhtml+xml"/>
<item id="c3" href="c3.xhtml" media-type="application/xhtml+xml"/>
<item id="cov" href="images/cover.png" media-type="image/png" properties="cover-image"/>
<item id="pic" href="images/pic.png" media-type="image/png"/>
<item id="css" href="style.css" media-type="text/css"/>
</manifest><spine><itemref idref="c0"/><itemref idref="c1"/><itemref idref="c2"/><itemref idref="c3"/></spine></package>`,
    'OPS/c0.xhtml': '<html><head><title>封面</title></head><body><h1>封面</h1></body></html>',
    'OPS/c1.xhtml': `<html><head><link rel="stylesheet" href="style.css"/><link rel="stylesheet" href="../../../../api/evil.css"/><link rel="stylesheet" href="/api/abs.css"/><style>.y{background:url(/api/library)}.z{background:url(//evil.example.com/z.png)}</style><style>.x{background:url(../../../../api/img/inl.png)}</style></head><body><h1>第一章</h1><p>${LONG}</p><p><img src="images/pic.png"/><img src="../../../../api/img/x.png"/></p><p>简体内存很大，要被划线。</p><p><a href="https://example.com/out">外连</a></p></body></html>`,
    'OPS/c2.xhtml': '<html><body><h1>第二章</h1><p>第二章也有一句要劃線的話。</p></body></html>',
    'OPS/c3.xhtml': '<html><body><p>壞章<img src="%E0%A4%A.png"/></p></body></html>',
    'OPS/style.css': '@import "sub.css";\n.p{background:url(images/pic.png)}\n.q{background:url(../../../../api/img/y.png)}\n.r{background:url(/api/library)}\n.s{background:url(//evil.example.com/s.png)}\n@font-face{font-family:f;src:url(fonts/f.woff2)}',
    'OPS/sub.css': '.sub{color:red}',
    'OPS/fonts/f.woff2': 'WOFF2',
    'OPS/images/pic.png': 'PNG-PIC',
    'OPS/images/cover.png': 'PNG-COVER',
    'OPS/evil.svg': svg,
    'OPS/run.js': 'alert(1)',
  })
}

async function freePort() {
  const server = createServer()
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  assert.ok(address && typeof address !== 'string')
  await new Promise<void>((resolve) => server.close(() => resolve()))
  return address.port
}
const LOGIN = { 'Tailscale-User-Login': 'a@example.com' }
const anon = {} as Record<string, string>

async function start(t: any) {
  const dir = mkdtempSync(join(tmpdir(), 'tandem-guest-epub-'))
  const articles = join(dir, 'articles'), books = join(dir, 'books'), data = join(dir, 'data'), dist = join(dir, 'dist')
  for (const d of [articles, books, data, dist]) mkdirSync(d)
  writeFileSync(join(articles, 'post.md'), '---\ntitle: 文章\n---\n# 文章\n\n一段字。\n')
  const file = join(books, 'book.epub')
  writeFileSync(file, book())
  writeFileSync(join(dist, 'index.html'), '<!doctype html><html><head><title>並讀</title></head><body><div id="app"></div></body></html>')
  writeFileSync(join(dist, 'og.png'), 'PNG-OG')
  const config = join(dir, 'tandem.yaml')
  writeFileSync(config, `users:\n  a@example.com: me\npublicBase: https://read.example.com/\nsources:\n  - { type: md, path: ${articles} }\n  - { type: epub, path: ${books} }\n`)
  const url = `http://127.0.0.1:${await freePort()}`
  const child = spawn(process.execPath, ['--experimental-strip-types', 'server/main.ts'], {
    env: { PATH: process.env.PATH, HOME: dir, TANDEM_DATA: data, TANDEM_CONFIG: config, TANDEM_DIST: dist, HOST: '127.0.0.1', PORT: new URL(url).port, TANDEM_SMB_CACHE_SETTLE_MS: '100' },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  let output = ''
  child.stdout.on('data', (b) => { output += b }); child.stderr.on('data', (b) => { output += b })
  t.after(async () => {
    if (child.exitCode === null && child.signalCode === null) {
      const close = once(child, 'close'); child.kill('SIGTERM')
      const timer = setTimeout(() => child.kill('SIGKILL'), 3000)
      try { await close } finally { clearTimeout(timer) }
    }
    rmSync(dir, { recursive: true, force: true })
  })
  const send = (path: string, method = 'GET', body?: unknown, headers: Record<string, string> = LOGIN) =>
    fetch(url + path, { method, headers: { 'Content-Type': 'application/json', ...headers }, body: body === undefined ? undefined : JSON.stringify(body) })
  async function api(path: string, method = 'GET', body?: unknown): Promise<any> {
    const r = await send(path, method, body)
    assert.equal(r.status, 200, `${method} ${path}: ${await r.clone().text()}`)
    return r.json()
  }
  const until = Date.now() + 30_000
  let epub = '', md = ''
  while (!(epub && md) && Date.now() < until) {
    if (child.exitCode !== null) assert.fail(output)
    try {
      const status = await send('/api/status').then((r) => r.json())
      if (status.count >= 2 && !status.scan.running) {
        const items = (await api('/api/library')).items
        epub = items.find((i: any) => i.kind === 'epub')?.id ?? ''
        md = items.find((i: any) => i.kind === 'md')?.id ?? ''
      }
    } catch { /* 還在啟動 */ }
    if (!(epub && md)) await new Promise((resolve) => setTimeout(resolve, 100))
  }
  assert.ok(epub && md, `scan timeout: ${output}`)
  const raw = (path: string) => new Promise<{ status: number; body: string; headers: Record<string, any> }>((ok, fail) => {
    const u = new URL(url)
    const req = request({ host: u.hostname, port: u.port, path, method: 'GET' }, (res) => {
      let body = ''
      res.on('data', (b) => { body += b }); res.on('end', () => ok({ status: res.statusCode!, body, headers: res.headers }))
    })
    req.on('error', fail); req.end()
  })
  return { file, data, epub, md, send, api, raw, output: () => output }
}
const snapshot = (data: string) => {
  const out: Record<string, unknown> = {}
  for (const name of ['user.db', 'catalog.db']) {
    const db = new Database(join(data, name), { readonly: true })
    for (const { name: table } of db.prepare("select name from sqlite_master where type = 'table' order by name").all() as { name: string }[]) {
      out[`${name}.${table}`] = db.prepare(`select * from "${table}"`).all()
    }
    db.close()
  }
  return out
}

test('guest epub routes', async (t) => {
  const s = await start(t)
  // Fred 劃線時沒開簡轉繁；分享時開：位置要照分享的文字重找
  await s.api(`/api/settings/${s.epub}`, 'PUT', { s2t: false })
  const doc1 = (await s.api(`/api/doc/${s.epub}/1`)).html
  const doc2 = (await s.api(`/api/doc/${s.epub}/2`)).html
  const mark = async (ch: number, html: string, quote: string, note: string | null) => {
    const T = htmlMarkIndex(html).T, q = indexWords(quote), start = T.indexOf(q)
    assert.ok(start >= 0, quote)
    return s.api('/api/marks', 'POST', { item: s.epub, ch, start, end: start + q.length, quote, note, color: 'line' })
  }
  await mark(1, doc1, '内存很大', '公開備註')
  await mark(2, doc2, '一句要劃線的話', null)
  const { code } = await s.api(`/api/share/${s.epub}`, 'PUT', { marks: true, notes: true, s2t: true })
  const { code: mdCode } = await s.api(`/api/share/${s.md}`, 'PUT', { marks: true, notes: true, s2t: false })
  const before = snapshot(s.data)
  const missing = (await s.raw('/s/' + 'Z'.repeat(22))).body

  await t.test('page: reader shell, description from a long chapter, cover as preview image', async () => {
    const r = await s.send(`/s/${code}`, 'GET', undefined, anon)
    assert.equal(r.status, 200)
    const page = await r.text()
    assert.ok(page.includes(`<meta name="tandem-guest" content="${code}">`))
    assert.match(page, /<meta property="og:description" content="這一章是正文/)
    assert.ok(page.includes(`<meta property="og:image" content="https://read.example.com/s/${code}/cover">`), page)
  })

  await t.test('item is the epub whitelist', async () => {
    const it = await (await s.send(`/s/${code}/item`, 'GET', undefined, anon)).json()
    assert.equal(it.kind, 'epub')
    assert.equal(it.chapters.length, 4)
    assert.equal(it.title, '測試書')
  })

  await t.test('doc: sanitized chapter, every url under this share, same words as the reader', async () => {
    const r = await s.send(`/s/${code}/doc/1`, 'GET', undefined, anon)
    assert.equal(r.status, 200)
    assert.equal(r.headers.get('cache-control'), 'no-store')
    const d = await r.json()
    const all = JSON.stringify(d)
    for (const bad of ['/api/', '../', 'evil.css']) assert.ok(!all.includes(bad), `${bad}: ${all}`)
    assert.ok(d.html.includes(`src="/s/${code}/file/OPS/images/pic.png"`), d.html)
    assert.deepEqual(d.styles, [`/s/${code}/css/OPS/style.css?r=4`])
    for (const bad of ['api', 'evil']) assert.ok(!d.inline.includes(bad), d.inline)
    assert.ok(d.html.includes('rel="noreferrer noopener"'))
    assert.equal(htmlMarkIndex(d.html).T, htmlMarkIndex(doc1).T)
  })

  await t.test('css and files: only from this book, scripts as text, svg sandboxed', async () => {
    const css = await s.send(`/s/${code}/css/OPS/style.css?r=4`, 'GET', undefined, anon)
    assert.equal(css.status, 200)
    assert.match(css.headers.get('content-type') ?? '', /text\/css/)
    const text = await css.text()
    assert.ok(text.includes('.sub'), '展開 @import')
    assert.ok(text.includes(`url("/s/${code}/file/OPS/images/pic.png")`) && text.includes(`url("/s/${code}/file/OPS/fonts/f.woff2")`), text)
    // review N2：/、//、帶協定的網址在接路徑之前就丟掉，不會被包成 /s/碼/file/OPS/api/...
    for (const bad of ['api', 'evil']) assert.ok(!text.includes(bad), `${bad}: ${text}`)
    const font = await s.send(`/s/${code}/file/OPS/fonts/f.woff2`, 'GET', undefined, anon)
    assert.equal(font.status, 200)
    assert.equal(await font.text(), 'WOFF2')
    const js = await s.send(`/s/${code}/file/OPS/run.js`, 'GET', undefined, anon)
    assert.match(js.headers.get('content-type') ?? '', /text\/plain/)
    const sv = await s.send(`/s/${code}/file/OPS/evil.svg`, 'GET', undefined, anon)
    assert.equal(sv.status, 200)
    assert.match(sv.headers.get('content-security-policy') ?? '', /sandbox/)
    const cover = await s.send(`/s/${code}/cover`, 'GET', undefined, anon)
    assert.equal(await cover.text(), 'PNG-COVER')
    assert.match(cover.headers.get('content-security-policy') ?? '', /sandbox/)
  })

  await t.test('every bad path gives the same 404', async () => {
    for (const p of [
      `/s/${code}/file/..%2F..%2Fbooks%2Fbook.epub`, `/s/${code}/file/%25ZZ`, `/s/${code}/file/%E0%A4%A`, `/s/${code}/file/OPS/missing.png`,
      `/s/${code}/css/%25ZZ`, `/s/${code}/css/OPS/missing.css`,
      `/s/${code}/doc/-1`, `/s/${code}/doc/1.5`, `/s/${code}/doc/4`, `/s/${code}/doc/01x`, `/s/${code}/doc/%200`, `/s/${code}/doc/`, `/s/${code}/doc/3`,
      `/s/${code}/md`, `/s/${code}/img/pic.png`,
      `/s/${mdCode}/doc/0`, `/s/${mdCode}/css/a.css`, `/s/${mdCode}/file/a.png`, `/s/${mdCode}/cover`,
    ]) {
      const r = await s.raw(p)
      assert.equal(r.status, 404, p)
      assert.equal(r.body, missing, p)
    }
  })

  await t.test('marks: per chapter, positions on the shared text, quotes from it', async () => {
    const marks = await (await s.send(`/s/${code}/marks`, 'GET', undefined, anon)).json()
    assert.deepEqual(marks.map((m: any) => [m.ch, m.quote]), [[1, '記憶體很大'], [2, '一句要劃線的話']])
    const d1 = (await (await s.send(`/s/${code}/doc/1`, 'GET', undefined, anon)).json()).html
    assert.equal(htmlMarkIndex(d1, convert).T.slice(marks[0].start, marks[0].end), indexWords('記憶體很大'))
    assert.equal(marks[0].note, '公開備註')
    assert.ok(!JSON.stringify(marks).includes('内存'), '不送資料庫原引文')
  })

  await t.test('md marks also carry quotes cut from the shared text', async () => {
    const md = (await s.api(`/api/md/${s.md}`)).html
    const T = htmlMarkIndex(md).T, q = indexWords('一段字'), k = T.indexOf(q)
    await s.api('/api/marks', 'POST', { item: s.md, ch: 0, start: k, end: k + q.length, quote: '一段字（資料庫版）', note: null, color: 'line' })
    const marks = await (await s.send(`/s/${mdCode}/marks`, 'GET', undefined, anon)).json()
    assert.deepEqual(marks.map((m: any) => m.quote), [])
    // 資料庫引文對不上文章：不送。換成對得上的
    await s.api('/api/marks', 'POST', { item: s.md, ch: 0, start: k, end: k + q.length, quote: '一段字', note: null, color: 'line' })
    const again = await (await s.send(`/s/${mdCode}/marks`, 'GET', undefined, anon)).json()
    assert.deepEqual(again.map((m: any) => m.quote), ['一段字'])
  })

  await t.test('reading writes nothing', async () => {
    const after = snapshot(s.data)
    delete (after as any)['user.db.marks']; delete (before as any)['user.db.marks']
    assert.deepEqual(after, before)
  })

  await t.test('deleted book: every entry gives the same 404', async () => {
    rmSync(s.file)
    for (const p of [`/s/${code}`, `/s/${code}/item`, `/s/${code}/doc/1`, `/s/${code}/css/OPS/style.css`, `/s/${code}/file/OPS/images/pic.png`, `/s/${code}/cover`, `/s/${code}/marks`]) {
      const r = await s.raw(p)
      assert.equal(r.status, 404, p)
      assert.equal(r.body, missing, p)
    }
  })
})

test('audio-only items still cannot be shared', async () => {
  const { ShareError, putShare } = await import('../server/share.ts')
  const { openDbs } = await import('../server/db.ts')
  const dir = mkdtempSync(join(tmpdir(), 'tandem-share-audio-'))
  const db = openDbs(dir)
  try {
    db.catalog.exec(`insert into versions(id, kind, path, title) values ('au1','audio','a.m4a','聲音'), ('ep1','epub','b.epub','書')`)
    assert.throws(() => putShare(db, 'me', 'au1', { marks: true, notes: true, s2t: false }), (e) => e instanceof ShareError && e.code === 'not-text')
    assert.match(putShare(db, 'me', 'ep1', { marks: true, notes: true, s2t: false }).code, /^[A-Za-z0-9_-]{22}$/)
  } finally {
    db.catalog.close(); db.user.close(); rmSync(dir, { recursive: true })
  }
})
