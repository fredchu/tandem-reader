import { guestCode } from './guest'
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
  font: 'sans' | 'serif' | 'kai' | 'book'
  pad: number // 左右留白，px
  measure: 'narrow' | 'normal' | 'wide'
  spacing: number | 'book' // 段落間距，em；book＝照書本
  indent: 'book' | 'on' | 'off'
  align: 'book' | 'justify' | 'start'
  bookStyle: boolean // 原書樣式：書最外層的留白、底色、字級等與寫死的字級；預設不套，由 Tandem 控制
  layout: 'scroll' | 'pages' | 'columns' // pages＝單欄翻頁
  vertical: 'book' | 'on' | 'off'
  s2t: boolean
  bilingual: 'both' | 'zh' | 'en'
  keepAlive: boolean
  sidebar: boolean // 寬螢幕時右邊固定的目錄欄
  controls: boolean // 下方的按鈕（播放器、上一頁下一頁、目錄）；收起時只留一條進度
  pageAnim: boolean // 翻頁時滑過去（電子紙一律不動）
  shelfView: 'list' | 'grid' // 書櫃：清單或封面牆
  shelfSort: 'added' | 'pub' // 書櫃排序：最近加入或發表日
}
// 訪客的偏好存在自己的名稱底下：Fred 用同一個瀏覽器開分享網址，也不會讀到或改到平常的設定
const KEY = guestCode ? 'tandem:guest:prefs' : 'tandem:prefs'
const defaults: Prefs = {
  eink: /boox|onyx/i.test(navigator.userAgent) || matchMedia('(update: slow)').matches,
  theme: 'system',
  lightTheme: 'cassette',
  darkTheme: 'night',
  fontSize: 17,
  lineHeight: 1.85,
  font: 'sans',
  pad: 22,
  measure: 'normal',
  spacing: 'book',
  indent: 'book',
  align: 'book',
  bookStyle: false,
  layout: 'scroll',
  vertical: 'book',
  s2t: true,
  bilingual: 'both',
  keepAlive: true,
  sidebar: true,
  controls: false,
  pageAnim: true,
  shelfView: 'list',
  shelfSort: 'added',
}
function load(): Prefs {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? '{}')
    const p = { ...defaults, ...raw }
    // 舊版存的是三段文字，換成對應的數字
    if (typeof p.pad === 'string') p.pad = ({ narrow: 14, normal: 22, wide: 40 } as Record<string, number>)[p.pad] ?? 22
    if (p.spacing === 'tight') p.spacing = 0.25
    if (p.spacing === 'loose') p.spacing = 1.25
    // 0.8.5 的「原書底色」併進「原書樣式」
    if (typeof raw.bookBg === 'boolean' && !('bookStyle' in raw)) p.bookStyle = raw.bookBg
    delete p.bookBg
    return p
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
const MEASURE = { narrow: '32em', normal: '40em', wide: '50em' }
export function applyPrefs() {
  const d = document.documentElement
  const t = activeTheme()
  d.dataset.eink = String(prefs.eink)
  d.dataset.theme = t
  const s = d.style
  s.setProperty('--fs', prefs.fontSize + 'px')
  s.setProperty('--lh', String(prefs.lineHeight))
  s.setProperty('--pad', prefs.pad + 'px')
  if (prefs.spacing !== 'book') s.setProperty('--pgap', prefs.spacing + 'em')
  s.setProperty('--measure', MEASURE[prefs.measure])
  // 同一個長度換成內文字級算的寬度，給雙欄量卡片寬用（卡片本身不是內文字級，em 會算錯）
  s.setProperty('--measure-fs', `calc(${parseFloat(MEASURE[prefs.measure])} * var(--fs))`)
  const meta = document.querySelector('meta[name=theme-color]')
  meta?.setAttribute('content', prefs.eink ? '#000000' : THEMES.find((x) => x.id === t)!.frame)
}
