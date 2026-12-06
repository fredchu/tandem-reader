// 書號 TND-001 起：伺服器照入庫先後編的號碼，編過就不變；第幾本進書庫一看就知道
export function catNo(no: number | null | undefined) {
  return no ? 'TND-' + String(no).padStart(3, '0') : 'TND-···'
}
// 每本書的色條順序：三色輪轉，讓架上的書背不會全部一樣
const ORDERS = [
  ['var(--red)', 'var(--yellow)', 'var(--blue)'],
  ['var(--yellow)', 'var(--blue)', 'var(--red)'],
  ['var(--blue)', 'var(--red)', 'var(--yellow)'],
]
export function stripes(id: string) {
  return ORDERS[parseInt(id.slice(6, 8), 16) % 3]
}
export function fmtTime(s: number) {
  if (!isFinite(s) || s < 0) s = 0
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const ss = Math.floor(s % 60)
  return (h ? h + ':' + String(m).padStart(2, '0') : String(m)) + ':' + String(ss).padStart(2, '0')
}
export function fmtDur(s: number) {
  const h = Math.floor(s / 3600)
  const m = Math.round((s % 3600) / 60)
  return h ? `${h} 小時 ${m} 分` : `${m} 分`
}
