// 個人設定存在這台裝置（電子紙模式、主題、字級等每台不同）
export type Theme = 'cassette' | 'kraft' | 'night' | 'ink' | 'navy'
export const THEMES: { id: Theme; name: string; dark: boolean; card: string; frame: string; ink: string }[] = [
  { id: 'cassette', name: '卡帶', dark: false, card: '#ffffff', frame: '#2a1c15', ink: '#1a1a1a' },
  { id: 'kraft', name: '牛皮紙', dark: false, card: '#f3e9d2', frame: '#3b2a1e', ink: '#2b2118' },
  { id: 'night', name: '夜間', dark: true, card: '#1d1612', frame: '#120c09', ink: '#e9dfd5' },
  { id: 'ink', name: '墨黑', dark: true, card: '#000000', frame: '#000000', ink: '#d6d6d6' },
  { id: 'navy', name: '藍帶', dark: true, card: '#132235', frame: '#0c1624', ink: '#dfe7f0' },
]
type Prefs = {
  eink: boolean
  theme: Theme | 'system'
  lightTheme: Theme
  darkTheme: Theme
  fontSize: number
  lineHeight: number
  font: 'sans' | 'serif' | 'book'
  pad: 'narrow' | 'normal' | 'wide'
  measure: 'narrow' | 'normal' | 'wide'
  spacing: 'book' | 'tight' | 'loose'
  indent: 'book' | 'on' | 'off'
  align: 'book' | 'justify' | 'start'
  layout: 'scroll' | 'columns'
  vertical: 'book' | 'on' | 'off'
  s2t: boolean
  bilingual: 'both' | 'zh' | 'en'
  keepAlive: boolean
  sidebar: boolean // 寬螢幕時右邊固定的目錄欄
  deck: boolean // 下方的播放器
}
const KEY = 'tandem:prefs'
const defaults: Prefs = {
  eink: /boox|onyx/i.test(navigator.userAgent) || matchMedia('(update: slow)').matches,
  theme: 'system',
  lightTheme: 'cassette',
  darkTheme: 'night',
  fontSize: 17,
  lineHeight: 1.85,
  font: 'sans',
  pad: 'normal',
  measure: 'normal',
  spacing: 'book',
  indent: 'book',
  align: 'book',
  layout: 'scroll',
  vertical: 'book',
  s2t: true,
  bilingual: 'both',
  keepAlive: true,
  sidebar: true,
  deck: true,
}
function load(): Prefs {
  try {
    return { ...defaults, ...JSON.parse(localStorage.getItem(KEY) ?? '{}') }
  } catch {
    return { ...defaults }
  }
}
export const prefs: Prefs = $state(load())
const dark = matchMedia('(prefers-color-scheme: dark)')
dark.addEventListener('change', () => applyPrefs())
export function savePrefs() {
  localStorage.setItem(KEY, JSON.stringify(prefs))
  applyPrefs()
}
export function activeTheme(): Theme {
  if (prefs.theme !== 'system') return prefs.theme
  return dark.matches ? prefs.darkTheme : prefs.lightTheme
}
const PAD = { narrow: '14px', normal: '22px', wide: '40px' }
const MEASURE = { narrow: '32em', normal: '40em', wide: '50em' }
export function applyPrefs() {
  const d = document.documentElement
  const t = activeTheme()
  d.dataset.eink = String(prefs.eink)
  d.dataset.theme = t
  const s = d.style
  s.setProperty('--fs', prefs.fontSize + 'px')
  s.setProperty('--lh', String(prefs.lineHeight))
  s.setProperty('--pad', PAD[prefs.pad])
  s.setProperty('--measure', MEASURE[prefs.measure])
  const meta = document.querySelector('meta[name=theme-color]')
  meta?.setAttribute('content', prefs.eink ? '#000000' : THEMES.find((x) => x.id === t)!.frame)
}
