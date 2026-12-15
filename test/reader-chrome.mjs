// npm run build 後，PLAYWRIGHT_MODULE 指向本機 playwright/index.mjs，BASELINE 可指定修改前的 dist。
import assert from 'node:assert/strict'
import { resolve } from 'node:path'
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')
const browser = await chromium.launch({ channel: 'chrome', headless: true })
const item = {
  id: 'book', kind: 'audio', realKind: 'audio', title: '試聽', author: '作者', lang: 'zh',
  chapters: [], cover: null, settings: {}, progress: null,
  audio: { id: 'voice', url: '/api/audio/voice?v=one', vtt: '/api/vtt/voice', duration: 10,
    lang: 'zh', cues: 1, cover: null, cueMap: null },
}
async function run(dir, native, paired = false, scenario = '') {
  const book = paired ? { ...item, kind: 'epub', realKind: 'epub',
    chapters: [{ title: '開頭', chars: 3 }, { title: '無聲章', chars: 4, subs: [{ id: 'quiet', title: '安靜小節' }] }],
    audio: { ...item.audio, cueMap: [[0, 1], [1, 1]] } } : item
  const reopen = scenario === 'reopen'
  let delayVtt = false
  if (reopen) {
    book.chapters = Array.from({ length: 5 }, (_, i) => ({ title: '章節' + i, chars: 3 }))
    book.audio.cueMap = [[0, 1], [1, 1], [1, 1], [1, 1], [1, 2]]
    book.audio.cues = 2
  }
  const page = await browser.newPage({ serviceWorkers: 'block' })
  page.setDefaultTimeout(6000)
  const writes = []
  page.on('pageerror', e => console.error(e))
  await page.route('**/*', route => {
    const req = route.request()
    const path = new URL(req.url()).pathname
    if (path.startsWith('/api/progress/') && req.method() !== 'GET') writes.push([path, req.postDataJSON()])
    if (path === '/api/audio/voice') return route.fulfill({ path: resolve(dir, 'silence.m4a'), contentType: 'audio/mp4' })
    if (path === '/api/library') return route.fulfill({ json: { items: [], scan: { running: false } } })
    if (path === '/api/vtt/voice' && delayVtt) return
    if (path === '/api/vtt/voice' && reopen) return route.fulfill({ body: 'WEBVTT\n\n00:00.000 --> 00:01.000\n第一句\n\n00:01.000 --> 00:10.000\n第五章' })
    if (path === '/api/vtt/voice') return route.fulfill({ body: 'WEBVTT\n\n00:00.000 --> 00:10.000\n第一句' })
    if (path.startsWith('/api/doc/')) return route.fulfill({ json: {
      html: path.endsWith('/0') ? '<p>第一句</p>' : reopen ? '<p>第五章</p>' : '<p>安靜閱讀</p>', styles: [], inline: '', bodyClass: '',
    } })
    if (path.startsWith('/api/')) return route.fulfill({ json: path === '/api/item/book' ? book : [] })
    return route.fulfill({ path: resolve(dir, path === '/' ? 'index.html' : path.slice(1)) })
  })
  if (native) await page.addInitScript(scenario => {
    window.messages = []
    window.webkit = { messageHandlers: { tandemAudio: { postMessage(m) {
      window.messages.push(m)
      if (scenario !== 'startup' && m.cmd === 'ready') queueMicrotask(() => window.__tandemAudio.update({ gen: 0, ackSeq: 0, t: 0, dur: 0, state: 'idle' }))
    } } } }
    window.Audio = class { constructor() { throw Error('不應建立網頁播放器') } }
  }, scenario)
  await page.goto('https://reader.example/#/r/book')
  if (scenario === 'startup') {
    await page.waitForFunction(() => performance.getEntriesByType('resource').some(e => e.name.includes('/api/vtt/')))
    await page.locator('main').dispatchEvent('touchmove')
    await page.evaluate(() => dispatchEvent(new Event('pagehide')))
    assert.equal(await page.evaluate(() => localStorage.getItem('tandem:pos:book')), null)
    await page.close()
    return
  }
  await page.getByText('第一句', { exact: true }).first().waitFor()
  await page.getByRole('button', { name: '底部按鈕' }).click()
  await page.getByRole('button', { name: '播放', exact: true }).click()
  if (native) {
    await page.evaluate(() => {
      dispatchEvent(new Event('pagehide'))
      const m = window.messages.find(m => m.cmd === 'load')
      window.__tandemAudio.update({ ...m, gen: 1, ackSeq: 0, t: 1, dur: 10, state: 'playing' })
    })
  }
  await page.getByText('播放中', { exact: true }).first().waitFor()
  if (reopen) {
    await page.getByText('第五章', { exact: true }).first().waitFor()
    await page.waitForFunction(() => JSON.parse(localStorage.getItem('tandem:pos:book'))?.ch === 4)
    await page.getByRole('button', { name: '回書櫃' }).click()
    await page.waitForURL('**/#/')
    await page.waitForTimeout(300)
    const local = () => page.evaluate(() => JSON.parse(localStorage.getItem('tandem:pos:book')))
    const before = await local()
    assert.equal(before.ch, 4)
    writes.length = 0
    delayVtt = true
    const request = page.waitForRequest('**/api/vtt/voice')
    await page.evaluate(() => { location.hash = '/r/book' })
    await request
    await page.waitForTimeout(850)
    const after = await local()
    console.log(dir, '播放中重開，字幕尚未回來', before.ch, after.ch, writes)
    assert.deepEqual(writes, [])
    assert.deepEqual(after, before)
    await page.close()
    return
  }
  await page.waitForTimeout(native ? 500 : 4700)
  await page.getByRole('button', { name: '暫停', exact: true }).click()
  if (native) {
    const messages = await page.evaluate(() => {
      const { req, ...m } = window.messages.find(m => m.cmd === 'load')
      window.__tandemAudio.update({ ...m, gen: 1, ackSeq: 0, t: 2, dur: 10, state: 'paused' })
      dispatchEvent(new Event('pagehide'))
      return window.messages
    })
    assert.deepEqual(messages.map(m => m.cmd), ['ready', 'load', 'pause'])
    assert.equal(messages[1].autoplay, true)
    assert.equal(messages[1].vttUrl, '/api/vtt/voice?av=one')
    if (scenario === 'anchor') {
      await page.getByText('第一句', { exact: true }).first().click({ position: { x: 10, y: 12 } })
      await page.getByRole('button', { name: '從這段開始唸' }).waitFor()
      await page.getByRole('button', { name: '安靜小節' }).click()
      await page.waitForFunction(() => window.messages.some(m => m.cmd === 'readPos' && m.pos.ch === 1))
      const pos = await page.evaluate(() => window.messages.find(m => m.cmd === 'readPos' && m.pos.ch === 1).pos)
      assert.ok(!('cue' in pos) && !('sec' in pos), JSON.stringify(pos))
    } else if (paired) {
      await page.getByRole('button', { name: /無聲章/ }).first().click()
      await page.getByText('安靜閱讀', { exact: true }).waitFor()
      const positions = await page.evaluate(() => {
        const { req, ...m } = window.messages.find(m => m.cmd === 'load')
        for (let i = 0; i < 4; i++) window.__tandemAudio.update({ ...m, gen: 1, ackSeq: 0, t: 2, dur: 10, state: 'paused' })
        dispatchEvent(new Event('pagehide'))
        return window.messages.filter(m => m.cmd === 'readPos')
      })
      assert.equal(positions.length, 1)
      assert.equal(positions[0].pos.ch, 1)
      assert.equal(positions[0].pos.sec, undefined)
      await page.waitForTimeout(300)
      assert.ok(await page.getByText('安靜閱讀', { exact: true }).isVisible())
      // 同一本書的原生播放器暫停在另一版本，跳回有聲章也只能送文字位置。
      await page.evaluate(() => {
        const { req, ...m } = window.messages.find(m => m.cmd === 'load')
        window.__tandemAudio.update({ ...m, audioUrl: '/api/audio/voice?v=old', gen: 2,
          ackSeq: 0, t: 2, dur: 10, state: 'paused' })
      })
      await page.getByRole('button', { name: /開頭/ }).first().click()
      await page.waitForFunction(() => window.messages.some(m => m.cmd === 'readPos' && m.gen === 2))
      const cross = await page.evaluate(() => window.messages.find(m => m.cmd === 'readPos' && m.gen === 2))
      assert.equal(cross.pos.ch, 0)
      assert.ok(!('cue' in cross.pos) && !('sec' in cross.pos))
    }
    assert.deepEqual(writes, [])
  } else {
    await page.waitForFunction(() => JSON.parse(localStorage.getItem('tandem:pos:book'))?.sec > 0)
    assert.ok(writes.some(([url, p]) => url === '/api/progress/book' && p.cue === 0))
  }
  console.log(dir, native ? '原生' : '瀏覽器', '開書與播放成功，網頁寫入', writes.length)
  await page.close()
}
try {
  for (const scenario of ['startup', 'anchor']) await run('dist', true, true, scenario)
  if (process.env.BASELINE) await run(process.env.BASELINE, false, true, 'reopen')
  await run('dist', false, true, 'reopen')
  if (process.env.BASELINE) await run(process.env.BASELINE, false)
  await run('dist', false)
  await run('dist', true)
  await run('dist', true, true)
} finally { await browser.close() }
