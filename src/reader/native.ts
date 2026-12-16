import type { Pos } from '../lib/api'
import { guestCode } from '../lib/guest.ts'
import type { Backend, PlayerState } from './player'

export type Media = { bookId: string; audioId: string; audioUrl: string }
type Metadata = Media & { title: string; artist: string }
export type Load = Metadata & {
  duration: number; startAt: number; autoplay: boolean
  vttUrl: string; coverUrl: string | null; cueMap: [number, number][] | null
}
export type Status = {
  req?: number; gen: number; ackSeq: number; t: number; dur: number; error?: string
} & ((Metadata & { state: Exclude<PlayerState, 'holding' | 'idle'> }) |
  ({ state: 'idle' } & { [K in keyof Metadata]: null }))
export type Inventory = {
  ready: boolean; removed: string[]
  list: (Media & { state: string; frac: number; bytes: number })[]
}
type Message = { cmd: string; [key: string]: unknown }
type Handler = { postMessage(message: Message): void }
declare global {
  interface Window {
    webkit?: { messageHandlers?: { tandemAudio?: Handler; tandemShare?: { postMessage(message: unknown): void } } }
    __tandemNativePos?: Record<string, Pos>
    __tandemNativeSaved?: Inventory
    __tandemAudio: {
      update(s: Status): void
      progress(p: { bookId: string; pos: Pos }): void
      saved(s: Inventory): void
    }
  }
}

export function versionedVtt(audio: { url: string; vtt: string }) {
  const v = new URLSearchParams(audio.url.split('?')[1]).get('v')
  if (!v) return audio.vtt
  const [path, query] = audio.vtt.split('?')
  const params = new URLSearchParams(query)
  params.set('av', v)
  return path + '?' + params
}

export function loadFor(item: { kind: string; title: string; author: string; cover: string | null },
  audio: { id: string; url: string; vtt: string; cover: string | null; duration: number; cueMap: Load['cueMap'] },
  bookId: string, startAt: number, autoplay: boolean): Load {
  return { bookId, audioId: audio.id, audioUrl: audio.url, vttUrl: versionedVtt(audio),
    coverUrl: item.cover ?? audio.cover, title: item.title, artist: item.author,
    duration: audio.duration, cueMap: item.kind === 'epub' ? audio.cueMap : null, startAt, autoplay }
}

export function matches(media: Media, id: string, audio: { id: string; url: string }) {
  return media.bookId === id && media.audioId === audio.id && media.audioUrl === audio.url
}

export class NativeBackend implements Backend {
  private handler: Handler
  private req = 0
  private seq = 0
  private waiting?: Load
  private pendingBooks = new Set<string>()
  private queue: Message[] = []
  private startup: Message[] = []
  private initialized = false
  private resolveReady!: () => void
  readonly ready = new Promise<void>(resolve => { this.resolveReady = resolve })
  confirmed?: Status
  media?: Metadata
  time = 0
  duration = 0
  state: PlayerState = 'idle'
  onTime: (t: number) => void = () => {}
  onState: (s: PlayerState) => void = () => {}
  onEvent: (message: string) => void = () => {}
  constructor(handler: Handler) { this.handler = handler }
  start() { this.handler.postMessage({ cmd: 'ready' }) }
  get readyReceived() { return this.initialized }
  get playing() { return this.state === 'loading' || this.state === 'playing' }
  owns(id: string) {
    return !this.initialized || this.pendingBooks.has(id) ||
      (this.confirmed?.state !== 'idle' && this.confirmed?.bookId === id)
  }
  paused(id: string) {
    return !this.waiting && this.state === 'paused' && this.confirmed?.bookId === id && this.confirmed.state === 'paused'
  }
  readPos(bookId: string, pos: Pos, sameMedia: boolean) {
    if (!this.paused(bookId)) return false
    if (!sameMedia) {
      // 文字仍屬於同一本書，但新版的字幕和秒數不能套用到舊音檔。
      const { sec, cue, ...text } = pos
      pos = text
    }
    this.send({ cmd: 'readPos', bookId, pos, gen: this.confirmed!.gen })
    return true
  }
  send(message: Message) {
    if (!this.initialized) this.startup.push(message)
    // Svelte 的 $state 陣列是 Proxy，WebKit 的 postMessage 會把它整個鍵丟掉，先轉成純資料。
    else this.handler.postMessage(JSON.parse(JSON.stringify(message)))
  }
  private control(message: Message) {
    if (this.waiting || !this.initialized) this.queue.push(message)
    else this.send({ ...message, gen: this.confirmed!.gen })
  }
  private set(state: PlayerState) {
    this.state = state
    this.onState(state)
  }
  load(data: Load) {
    this.pendingBooks.add(data.bookId)
    this.waiting = this.media = data
    this.queue = []
    this.time = data.startAt
    this.duration = data.duration
    this.send({ cmd: 'load', req: ++this.req, ...data })
    this.set(data.autoplay ? 'loading' : 'paused')
  }
  play() { this.control({ cmd: 'play' }); this.set('loading') }
  pause() { this.control({ cmd: 'pause' }); this.set('paused') }
  stop() { this.control({ cmd: 'stop' }) }
  toggle() { if (this.playing) this.pause(); else this.play() }
  jump(d: number) { this.seek(this.time + d, true) }
  seek(t: number, keepPlaying = false) {
    this.time = Math.max(0, t)
    this.control({ cmd: 'seek', seq: ++this.seq, t: this.time })
    this.onTime(this.time)
    if (keepPlaying && !this.playing) this.play()
  }
  update(s: Status) {
    if (this.confirmed && s.gen < this.confirmed.gen) return
    if (!this.initialized) {
      this.initialized = true
      this.confirmed = s
      this.resolveReady()
      for (const message of this.startup.splice(0)) this.send(message)
      if (this.waiting) return
    } else if (this.waiting ? s.req !== this.req : s.req != null) return

    // 拒絕載入時，回覆描述仍在播放的媒體，不能對它執行目標書的指令。
    if (this.waiting && s.state !== 'error' && s.error != null) this.queue = []
    const newGeneration = s.gen !== this.confirmed?.gen || !!this.waiting
    this.pendingBooks.clear()
    this.waiting = undefined
    this.confirmed = s
    this.media = s.state === 'idle' ? undefined : s
    this.duration = s.dur
    const queued = this.queue.splice(0)
    if (newGeneration && !queued.some(m => m.cmd === 'seek')) this.seq = s.ackSeq
    const acceptTime = s.ackSeq >= this.seq
    this.seq = Math.max(this.seq, s.ackSeq)
    if (acceptTime) this.time = s.t
    for (const message of queued) this.control(message)
    const intent = queued.findLast(m => m.cmd === 'play' || m.cmd === 'pause')
    this.set(s.state === 'error' || !intent ? s.state : intent.cmd === 'play' ? 'loading' : 'paused')
    if (acceptTime) this.onTime(this.time)
    if (s.error) this.onEvent(s.error)
  }
}

// 訪客模式不接 iOS App 的原生橋：不播放、不存書、不收送進度
const handler = !guestCode && typeof window !== 'undefined' && window.webkit?.messageHandlers?.tandemAudio
export const native = handler ? new NativeBackend(handler) : null
export const nativeOwns = (id: string) => native?.owns(id) ?? false
