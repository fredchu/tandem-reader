import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { buildSync } from 'esbuild'

// 最上面停在短行（段尾、小標題）時，讀到的位置和聲音要記在那一行，不可以記成下一段。
// 那一行中間是空的：只問那一點，會問到下一段。重開時就從下一段開始，少看一行。
// 中英對照只顯示一種時，問到的字可能落在藏起來的那種語言，重開會跳很遠
const chrome = process.env.TANDEM_TEST_CHROME ?? (process.platform === 'darwin' ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' : '/usr/bin/chromium')

const page = `
import { Book } from './src/reader/engine.ts';
import { buildIndex, rangeOf, offsetAt } from './src/reader/textindex.ts';
document.body.style.margin = '0';
const host = document.createElement('div');
host.style.cssText = 'width:360px;height:600px;overflow:auto;padding:0 16px;box-sizing:border-box;font:18px/1.8 sans-serif';
const root = document.createElement('div');
host.append(root); document.body.append(host);
const style = document.createElement('style');
document.head.append(style);
const zh = ['河岸的鳥兒飛過水面。', '風從山那邊吹來，帶著一點雨的味道。', '他停下來看了一會兒。', '遠處有人在叫他的名字，聲音很小。'];
const en = ['The birds flew over the river. ', 'Wind came down from the hills with a smell of rain. ', 'He stopped and looked for a while. ', 'Someone far away was calling his name. '];
const zhEnd = ['好。', '他笑了。', '', '雨停了，天很亮。', '走吧。'];
const enEnd = ['Yes.', 'He smiled.', '', 'The rain stopped and the sky was bright.', 'Go.'];
const out = {};
// content：mono＝只有中文；zh、en＝中英對照，只顯示那一種（另一種用 display:none 藏起來，跟網頁版一樣）
for (const content of ['mono', 'zh', 'en']) {
  let html = '';
  for (let i = 0; i < 60; i++) {
    if (i % 6 === 3) html += '<h3>第' + i + '節</h3>';
    let a = '', b = '';
    for (let j = 0; j < 2 + (i * 7 + 3) % 5; j++) { a += zh[(i + j) % 4]; b += en[(i + j) % 4]; }
    // 段尾長短打散，最後一行才會有短的
    a += zhEnd[(i * 3) % 5]; b += enEnd[(i * 3) % 5];
    html += content === 'mono' ? '<p>' + a + '</p>' : '<p class="src">' + b + '</p><p class="tgt">' + a + '</p>';
  }
  root.innerHTML = html;
  style.textContent = content === 'zh' ? '.src{display:none}' : content === 'en' ? '.tgt{display:none}' : '';
  const shown = content === 'en' ? '.src' : content === 'zh' ? '.tgt' : 'p';
  const book = new Book({}, host, root, document.head);
  const ix = buildIndex(root);
  // 有聲書只對看得到的那種語言
  const aix = content === 'mono' ? ix : buildIndex(root, content === 'zh' ? '.src' : '.tgt');
  book.ix = ix; book.aix = aix;
  // 句子：每段照原文的句號切（文字索引不算標點，要用原文去對）；小標題的字不唸，不放進任何一句
  const at = (x, el, i) => offsetAt(x, el.firstChild, i);
  const heads = [...root.querySelectorAll('h3')].map(h => [at(ix, h, 0), at(ix, h, h.firstChild.data.length)]);
  const spans = [], spansIx = [];
  for (const p of root.querySelectorAll(shown)) {
    const s = p.firstChild.data;
    let from = 0;
    for (let i = 0; i < s.length; i++) if (s[i] === '。' || s[i] === '.') {
      spans.push([at(aix, p, from), at(aix, p, i + 1)]);
      spansIx.push([at(ix, p, from), at(ix, p, i + 1)]);
      from = i + 1;
    }
  }
  book.spans = spans; book.cueFrom = 0; book.cueTo = spans.length;
  const box = k => rangeOf(ix, k, k + 1)?.getBoundingClientRect();
  // 要試的位置：每段最後一行（短的算短行）、小標題、段中間的長行
  const tries = [];
  for (const p of root.querySelectorAll(shown)) {
    const a = at(ix, p, 0), b = at(ix, p, p.firstChild.data.length);
    tries.push({ k: b - 1, kind: 'end' });
    tries.push({ k: a + Math.floor((b - a) / 2), kind: 'mid' });
  }
  for (const [a] of heads) tries.push({ k: a, kind: 'head' });
  for (const flow of ['y', 'page']) {
    book.flow = flow;
    host.scrollTop = 0;
    // 最上面那一行：上下捲動看讀的那一點；單欄翻頁看遮罩下第一個看得到的字。藏起來的字量不到大小，不算
    const line = () => {
      const y = book.readPoint().y;
      const clip = Number(/ (-?[\\d.]+)px/.exec(root.style.clipPath)?.[1] ?? NaN) + root.getBoundingClientRect().top;
      let top = Infinity;
      const boxes = [];
      for (let m = 0; m < ix.T.length; m++) {
        const r = box(m);
        boxes.push(r);
        if (!r || !r.height) continue;
        if (flow === 'page' && r.top >= clip - 1.5) top = Math.min(top, r.top);
      }
      const onLine = m => { const r = boxes[m]; if (!r || !r.height) return false; return flow === 'y' ? r.top <= y && r.bottom > y : Math.abs(r.top - top) < 2; };
      let first = -1, last = -1;
      for (let m = 0; m < ix.T.length; m++) if (onLine(m)) { if (first < 0) first = m; last = m; }
      return { first, last, boxes, onLine };
    };
    const count = { 短行: 0, 長行: 0, 小標題: 0 }, wrong = [];
    for (const { k, kind } of tries) {
      book.scrollToOff(k);
      const { first, last, boxes, onLine } = line();
      if (first < 0) continue;
      if (host.scrollTop >= host.scrollHeight - host.clientHeight - 2) continue; // 捲到底了，上面那一行不是要試的那一行
      const width = boxes[last].right - boxes[first].left;
      const k0 = kind === 'head' ? 'heading' : kind === 'end' && width < (host.getBoundingClientRect().width - 32) / 2 ? 'short' : kind === 'mid' ? 'long' : '';
      if (!k0) continue;
      const name = { short: '短行', long: '長行', heading: '小標題' }[k0];
      count[name]++;
      const tp = book.topPos();
      if (!onLine(tp.off)) wrong.push(name + '：位置記在第 ' + tp.off + ' 字，那一行是 ' + first + '～' + last);
      // 聲音：那一行有句子就要是其中一句；沒有（小標題）就是下面第一句
      const cue = book.topCue(), s = spansIx[cue];
      const here = spansIx.map((sp, j) => [sp, j]).filter(([[a, b]]) => { for (let m = a; m < b; m++) if (onLine(m)) return true; return false; }).map(([, j]) => j);
      const want = here.length ? here : [spansIx.findIndex(([a]) => a > last)];
      if (!want.includes(cue)) wrong.push(name + '：聲音記成第 ' + cue + ' 句（' + (s ? s[0] + '～' + s[1] : '') + '），那一行是 ' + first + '～' + last + '，要的是 ' + want.join('、'));
      // 用存的位置重開：要停在同一行
      host.scrollTop = 0;
      book.scrollToOff(tp.off);
      const again = line();
      if (again.first !== first) wrong.push(name + '：存第 ' + tp.off + ' 字，重開停在 ' + again.first + '～' + again.last + '，原本是 ' + first + '～' + last);
    }
    out[content + ' ' + flow] = { count, wrong };
  }
}
document.body.innerHTML = '<pre id="result">' + JSON.stringify(out).replace(/</g, '\\\\u003c') + '</pre>';
`

test('最上面停在短行或小標題時，位置和聲音都記在那一行，重開也停在那一行（上下捲動、單欄翻頁；中英對照只顯示一種）', { skip: !existsSync(chrome) }, (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'top-line-browser-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const bundle = buildSync({ stdin: { contents: page, resolveDir: process.cwd(), loader: 'ts' }, bundle: true, write: false, format: 'iife' }).outputFiles[0].text
  const file = join(dir, 'index.html')
  writeFileSync(file, '<meta charset="utf-8"><body><script>' + bundle.replace(/<\/script/gi, '<\\/script') + '</script>')
  const dom = execFileSync(chrome, ['--headless', '--no-sandbox', '--disable-gpu', '--mute-audio', '--disable-background-networking', '--window-size=390,844', '--user-data-dir=' + join(dir, 'profile'), '--dump-dom', 'file://' + file], { encoding: 'utf8', timeout: 240_000, stdio: ['ignore', 'pipe', 'pipe'] })
  const result = dom.match(/<pre id="result">([^<]+)<\/pre>/)?.[1]
  assert.ok(result, dom.slice(-2000))
  const out = JSON.parse(result.replace(/&amp;/g, '&'))
  const bad: string[] = []
  for (const [name, { count, wrong }] of Object.entries(out) as [string, { count: Record<string, number>; wrong: string[] }][]) {
    t.diagnostic(name + ' ' + JSON.stringify(count) + ' 錯 ' + wrong.length)
    // 三種都要真的試到，不然這個測試抓不到毛病
    for (const n of ['短行', '長行', '小標題']) if (count[n] < 2) bad.push(name + ' 只試到 ' + count[n] + ' 次' + n)
    bad.push(...wrong.map((w) => name + ' ' + w))
  }
  assert.deepEqual(bad, [])
})
