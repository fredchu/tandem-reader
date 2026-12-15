// 播放器：原型在 iPhone 上驗證過的做法
// - AirPods 點兩下／三下只認 nexttrack／previoustrack → 快轉 30／倒轉 15
// - 背景暫停會讓主畫面網頁 app 休眠叫不醒（WebKit 243258）→ 背景時改播無聲音檔「假暫停」，最多 30 分鐘
export type PlayerState = 'idle' | 'loading' | 'playing' | 'paused' | 'holding' | 'error'

const HOLD_LIMIT = 30 * 60 * 1000

export interface Backend {
  state: PlayerState
  readonly time: number
  readonly duration: number
  readonly playing: boolean
  onState: (state: PlayerState) => void
  onTime: (time: number) => void
  onEvent: (message: string) => void
  play(): void
  pause(): void
  toggle(): void
  seek(time: number, keepPlaying?: boolean): void
  jump(delta: number): void
}

export class Player implements Backend {
  a = new Audio()
  silent = new Audio('/silence.m4a')
  hold: { t: number; since: number } | null = null
  state: PlayerState = 'idle'
  keepAlive = true
  onState: (s: PlayerState) => void = () => {}
  onTime: (t: number) => void = () => {}
  onEvent: (msg: string) => void = () => {}

  constructor() {
    this.a.preload = 'metadata'
    this.silent.loop = true
    this.a.addEventListener('timeupdate', () => {
      if (this.hold) return this.checkHold()
      this.onTime(this.a.currentTime)
      this.positionState()
    })
    this.a.addEventListener('playing', () => !this.hold && this.set('playing'))
    this.a.addEventListener('waiting', () => !this.hold && !this.a.paused && this.set('loading'))
    this.a.addEventListener('pause', () => !this.hold && this.set('paused'))
    this.a.addEventListener('ended', () => this.set('paused'))
    this.a.addEventListener('error', () => {
      this.set('error')
      this.onEvent('音檔讀不到：' + (this.a.error?.message || this.a.error?.code || ''))
    })
    this.silent.addEventListener('timeupdate', () => this.checkHold())
  }

  load(url: string, meta: { title: string; artist: string; artwork?: string }) {
    if (this.a.src.endsWith(url)) return
    this.a.src = url
    this.set('paused')
    if ('mediaSession' in navigator) {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: meta.title,
        artist: meta.artist,
        artwork: meta.artwork ? [{ src: meta.artwork, sizes: '512x512' }] : [{ src: '/icon-512.png', sizes: '512x512', type: 'image/png' }],
      })
      const ms = navigator.mediaSession
      ms.setActionHandler('play', () => this.play())
      ms.setActionHandler('pause', () => this.pause())
      ms.setActionHandler('nexttrack', () => this.jump(30))
      ms.setActionHandler('previoustrack', () => this.jump(-15))
      try {
        ms.setActionHandler('seekto', (d) => d.seekTime != null && this.seek(d.seekTime, true))
      } catch {
        // 舊版不支援
      }
    }
  }

  get time() {
    return this.hold ? this.hold.t : this.a.currentTime
  }
  get duration() {
    return this.a.duration || 0
  }
  get playing() {
    return this.state === 'playing' || this.state === 'loading'
  }

  private set(s: PlayerState) {
    this.state = s
    try {
      navigator.mediaSession.playbackState = s === 'playing' || s === 'loading' ? 'playing' : 'paused'
    } catch {
      // 不支援就算了
    }
    this.onState(s)
  }

  seek(t: number, keepPlaying = false) {
    if (this.hold) this.endHold()
    const go = () => {
      this.a.currentTime = Math.max(0, t)
      this.onTime(this.a.currentTime)
    }
    if (this.a.readyState >= 1) go()
    else this.a.addEventListener('loadedmetadata', go, { once: true })
    if (keepPlaying && this.a.paused) this.play()
  }

  play() {
    if (this.hold) this.endHold()
    this.set('loading')
    this.a.play().catch((e) => {
      this.set('paused')
      this.onEvent('播放失敗：' + e.message)
    })
  }

  pause() {
    // 假暫停時控制中心還顯示「暫停」鈕，這時再按＝想繼續聽
    if (this.hold) return this.play()
    if (document.visibilityState === 'hidden' && this.keepAlive && !this.a.paused) return this.startHold()
    this.a.pause()
  }

  toggle() {
    if (this.playing) this.pause()
    else this.play()
  }

  jump(d: number) {
    const base = this.time
    this.seek(Math.max(0, base + d), true)
  }

  private startHold() {
    this.hold = { t: this.a.currentTime, since: Date.now() }
    this.a.pause()
    this.silent.currentTime = 0
    this.silent.play().catch(() => {})
    this.set('holding')
  }
  private endHold() {
    const t = this.hold!.t
    this.hold = null
    this.silent.pause()
    this.a.currentTime = t
  }
  private checkHold() {
    if (this.hold && Date.now() - this.hold.since > HOLD_LIMIT) {
      this.endHold()
      this.a.pause()
      this.set('paused')
    }
  }
  private positionState() {
    const ms = navigator.mediaSession
    if (!ms?.setPositionState || !this.a.duration) return
    try {
      ms.setPositionState({ duration: this.a.duration, position: this.a.currentTime, playbackRate: this.a.playbackRate })
    } catch {
      // 數值暫時不合法（例如剛換檔）
    }
  }

  destroy() {
    this.a.pause()
    this.silent.pause()
    this.a.removeAttribute('src')
    this.a.load()
  }
}
