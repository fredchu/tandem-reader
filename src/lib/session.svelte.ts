import type { Hit } from './search'
import { native } from '../reader/native'
import { adoptPos, flush } from './api'
import { receiveSaved } from './offline'
import { Player, type Backend, type PlayerState } from '../reader/player'
import { guestCode } from './guest'

// 全站只有一個播放器：回書櫃時照樣在播。訪客沒有聲音：不建播放器（它一建就去抓 /silence.m4a）
const silent: Backend = {
  state: 'idle', time: 0, duration: 0, playing: false,
  onState() {}, onTime() {}, onEvent() {}, play() {}, pause() {}, toggle() {}, seek() {}, jump() {},
}
export const browser = native || guestCode ? null : new Player()
export const player: Backend = native ?? browser ?? silent
const listeners = new Set<() => void>()
export function subscribePlayer(fn: () => void) {
  listeners.add(fn)
  return () => { listeners.delete(fn) }
}
player.onTime = t => {
  if (native && t === now.time) return
  now.time = t
  for (const fn of listeners) fn()
}
export const now = $state({ id: '', audioId: '', audioUrl: '', title: '', author: '', state: 'idle' as PlayerState, time: 0, duration: 0, toast: '' })
player.onState = (s) => {
  if (native) {
    const m = native.media
    now.id = m?.bookId ?? ''
    now.audioId = m?.audioId ?? ''
    now.audioUrl = m?.audioUrl ?? ''
    now.title = m?.title ?? ''
    now.author = m?.artist ?? ''
    now.time = native.time
  }
  now.state = s
  now.duration = player.duration
  if (native) for (const fn of listeners) fn()
}
let toastTimer = 0
export function toast(msg: string) {
  now.toast = msg
  clearTimeout(toastTimer)
  toastTimer = window.setTimeout(() => (now.toast = ''), 3200)
}
player.onEvent = toast

if (native) {
  window.__tandemAudio = {
    update: s => native!.update(s),
    progress: ({ bookId, pos }) => adoptPos(bookId, pos),
    saved: receiveSaved,
  }
  native.start()
  if (window.__tandemNativeSaved) receiveSaved(window.__tandemNativeSaved)
  void native.ready.then(flush)
}

export const route = $state({ path: location.hash.slice(1) || '/' })
addEventListener('hashchange', () => (route.path = location.hash.slice(1) || '/'))
export const go = (p: string) => (location.hash = p)

let target: Hit | null = null
export function openHit(hit: Hit) {
  target = hit
  go(`/r/${hit.id}`)
}
export function takeHit(id: string) {
  const hit = target
  target = null
  return hit?.id === id ? hit : null
}
