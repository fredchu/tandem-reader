import { Player, type PlayerState } from '../reader/player'

// 全站只有一個播放器：回書櫃時照樣在播
export const player = new Player()
export const now = $state({ id: '', title: '', author: '', state: 'idle' as PlayerState, time: 0, duration: 0, toast: '' })
player.onState = (s) => {
  now.state = s
  now.duration = player.duration
}
let toastTimer = 0
export function toast(msg: string) {
  now.toast = msg
  clearTimeout(toastTimer)
  toastTimer = window.setTimeout(() => (now.toast = ''), 3200)
}
player.onEvent = toast

export const route = $state({ path: location.hash.slice(1) || '/' })
addEventListener('hashchange', () => (route.path = location.hash.slice(1) || '/'))
export const go = (p: string) => (location.hash = p)
