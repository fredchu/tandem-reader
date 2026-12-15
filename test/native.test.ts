import test from 'node:test'
import assert from 'node:assert/strict'
import type { Load, Status } from '../src/reader/native.ts'
const { NativeBackend, matches, loadFor }: typeof import('../src/reader/native.ts') = await import('../src/reader/native.ts?isolated' as string)

const load: Load = {
  bookId: 'book', audioId: 'voice', audioUrl: '/api/audio/voice?v=1', vttUrl: '/api/vtt/voice?av=1',
  coverUrl: null, cueMap: null, duration: 50, title: '書', artist: '作者', startAt: 4, autoplay: true,
}
const paused: Status = { ...load, state: 'paused', t: 4, dur: 50, gen: 3, ackSeq: 0 }
function setup() {
  const messages: any[] = []
  const player = new NativeBackend({ postMessage: m => messages.push(m) })
  player.start()
  return { player, messages }
}

test('P1、P3、R1：ready 前排隊，換書期間兩本都鎖住，僅最新 req 放行', () => {
  const { player: p, messages } = setup()
  p.load(load)
  p.play()
  p.load({ ...load, bookId: 'next' })
  p.pause()
  p.seek(8)
  p.seek(11)
  assert.deepEqual(messages, [{ cmd: 'ready' }])
  assert.ok(p.owns('other'))
  p.update(paused)
  assert.deepEqual(messages[1], { cmd: 'load', req: 1, ...load })
  assert.ok(p.owns('book') && p.owns('next') && !p.owns('other'))
  p.update({ ...paused, req: 1, gen: 4 })
  assert.equal(messages.length, 3)
  p.update({ ...paused, req: 2, gen: 5, bookId: 'next' })
  assert.deepEqual(messages.slice(3), [
    { cmd: 'pause', gen: 5 }, { cmd: 'seek', gen: 5, seq: 1, t: 8 }, { cmd: 'seek', gen: 5, seq: 2, t: 11 },
  ])
  assert.equal(p.time, 11)
  assert.equal(p.owns('book'), false)
})

test('P2、P5、W1：本地意圖同步，舊 gen 和落後的 ackSeq 不能拉回時間，錯誤交給 onEvent', () => {
  const { player: p, messages } = setup()
  p.update(paused)
  p.play()
  assert.equal(p.state, 'loading')
  p.pause()
  assert.equal(p.state, 'paused')
  p.seek(20)
  p.update({ ...paused, gen: 2, ackSeq: 1 })
  p.update(paused)
  assert.equal(p.time, 20)
  p.update({ ...paused, ackSeq: 1, t: 50 })
  assert.equal(p.time, 50)
  p.toggle()
  assert.deepEqual(messages.at(-1), { cmd: 'play', gen: 3 })
  let error = ''
  p.onEvent = m => { error = m }
  p.update({ ...paused, state: 'error', error: '讀不到音檔' })
  assert.equal(error, '讀不到音檔')
  assert.ok(p.owns('book'))
  p.stop()
  assert.deepEqual(messages.at(-1), { cmd: 'stop', gen: 3 })
  const idle = { state: 'idle' as const, gen: 3, ackSeq: 1, bookId: null, audioId: null,
    audioUrl: null, title: null, artist: null, t: 0, dur: 0 }
  p.update({ ...idle, gen: 0 })
  assert.ok(p.owns('book'))
  p.update(idle)
  assert.ok(!p.owns('book'))
  assert.equal(p.time, 0)
})

test('P4、W2：書、音檔、含版本網址都要相符', () => {
  const audio = { id: load.audioId, url: load.audioUrl }
  assert.ok(matches(load, 'book', audio))
  assert.ok(!matches(load, 'next', audio))
  assert.ok(!matches(load, 'book', { ...audio, id: 'other' }))
  assert.ok(!matches(load, 'book', { ...audio, url: audio.url + '2' }))
})

test('R2、R3：本地暫停不算，確認後才可送文字位置，不補舊秒數', () => {
  const { player: p, messages } = setup()
  const pos = { ch: 1, off: 3, at: 100 }
  p.update({ ...paused, state: 'playing' })
  p.pause()
  assert.ok(!p.readPos('book', pos, true))
  p.update(paused)
  assert.ok(!p.readPos('other', pos, true))
  assert.ok(p.readPos('book', pos, true))
  assert.deepEqual(messages.at(-1), { cmd: 'readPos', bookId: 'book', gen: 3, pos })
})

test('R1、R4、R5：ready 前不送，原生採納不入列，409 不刪同書較新操作', async () => {
  const storage = new Map<string, string>()
  const writes: string[] = []
  const pos = { ch: 2, at: 5 }
  Object.assign(globalThis, {
    window: { webkit: { messageHandlers: { tandemAudio: { postMessage() {} } } }, __tandemNativePos: { book: pos } },
    addEventListener() {}, localStorage: { getItem: (k: string) => storage.get(k), setItem: (k: string, v: string) => storage.set(k, v) },
    fetch: async (url: string) => {
      writes.push(url)
      api.savePos('other', { ...pos, at: 8 }, false)
      return new Response(null, { status: 409 })
    },
  })
  Object.assign(navigator, { sendBeacon: (url: string) => writes.push(url) })
  const { native } = await import('../src/reader/native.ts')
  // api 和原生單例須共用同一個模組。
  const api = await import('../src/lib/api.ts')
  api.savePos('text', pos, true)
  api.savePos('text', { ...pos, at: 4 }, true)
  api.savePos('book', { ...pos, at: 12 }, true)
  assert.equal(api.localPos('text'), null)
  assert.equal(api.localPos('book'), null)
  assert.ok(!storage.has('tandem:pending'))
  storage.set('tandem:pending', JSON.stringify({ book: pos, other: pos }))
  await api.flush()
  assert.deepEqual(writes, [])
  native!.update(paused)
  await native!.ready
  await api.flush()
  assert.equal(api.localPos('text')?.at, 5)
  assert.equal(api.localPos('book'), null)
  api.savePos('book', { ...pos, at: 9 }, true)
  api.beacon('book', pos)
  assert.equal(api.pickPos('book', { ch: 1, at: 4 })?.at, 5)
  api.adoptPos('book', { ...pos, at: 7 })
  api.adoptPos('book', pos)
  assert.equal(api.pickPos('book', null)?.at, 7)
  assert.equal(api.pickPos('book', { ...pos, at: 10 })?.at, 10)
  assert.deepEqual(writes, ['/api/progress/other', '/api/progress/text'])
  const pending = JSON.parse(storage.get('tandem:pending')!)
  assert.equal(pending.book.at, 5)
  assert.equal(pending.other.at, 8)
})

test('P1：md 配對書即使有章節表也送 null，epub 保留原表', () => {
  const { player, messages } = setup()
  player.update(paused)
  const audio = { id: 'voice', url: load.audioUrl, vtt: '/api/vtt/voice', duration: 50,
    cover: null, cueMap: [[0, 3], [3, 7]] as [number, number][] }
  for (const kind of ['md', 'epub']) {
    player.load(loadFor({ kind, title: '書', author: '作者', cover: null }, audio, 'book', 0, true))
    assert.deepEqual(messages.at(-1).cueMap, kind === 'md' ? null : audio.cueMap)
  }
})

test('Q-app-4：拒絕 load 保留原書與時間，丟掉目標書指令並交還寫入權', () => {
  const { player: p, messages } = setup()
  const errors: string[] = []
  p.onEvent = message => errors.push(message)
  p.update(paused)
  p.load({ ...load, bookId: 'next' })
  p.seek(42)
  p.play()
  p.update({ ...paused, req: 0, error: '過期' })
  assert.ok(p.owns('next'))
  p.update({ ...paused, req: 1, error: '網址不合格' })
  assert.deepEqual(messages.map(m => m.cmd), ['ready', 'load'])
  assert.deepEqual(errors, ['網址不合格'])
  assert.ok(!p.owns('next') && p.owns('book') && p.paused('book'))
  assert.equal(p.time, paused.t)
  p.play()
  assert.deepEqual(messages.at(-1), { cmd: 'play', gen: paused.gen })
})

test('Q-app-5：同書不同版本暫停時只送文字位置，不改原始位置，播放中不送', () => {
  const { player: p, messages } = setup()
  const pos = { ch: 2, off: 8, ctx: '段落', frac: 0.2, at: 10, sec: 12, cue: 4 }
  p.update(paused)
  const same = matches(paused, 'book', { id: 'voice', url: '/api/audio/voice?v=2' })
  assert.ok(p.readPos('book', pos, same))
  assert.deepEqual(messages.at(-1), { cmd: 'readPos', bookId: 'book', gen: 3,
    pos: { ch: 2, off: 8, ctx: '段落', frac: 0.2, at: 10 } })
  assert.ok(p.readPos('book', pos, true))
  assert.equal(messages.at(-1).pos.sec, 12)
  assert.equal(messages.at(-1).pos.cue, 4)
  p.update({ ...paused, state: 'playing' })
  assert.ok(!p.readPos('book', pos, same))
  assert.equal(messages.length, 3)
})

test('P1：送給 App 的訊息是純資料副本，Proxy 陣列不會在 postMessage 時消失', () => {
  const { player: p, messages } = setup()
  p.update(paused)
  const cueMap = new Proxy<[number, number][]>([[0, 10], [10, 10]], {})
  p.load({ ...load, cueMap })
  const sent = messages.find(m => m.cmd === 'load')
  assert.deepEqual(sent.cueMap, [[0, 10], [10, 10]])
  assert.notEqual(sent.cueMap, cueMap)
})
