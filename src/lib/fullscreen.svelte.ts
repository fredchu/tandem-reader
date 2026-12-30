// 電腦和 Android 用瀏覽器全螢幕；iPhone 不支援（fullscreenEnabled 為 false），
// 改成假全螢幕：收起頂端列和底部按鈕，內容蓋滿畫面，右上角留一顆退出鈕（跟片架站一樣）。
// 書櫃和閱讀頁共用同一份狀態：在書櫃開了全螢幕，點進文章還是全螢幕
const realFull = !!document.fullscreenEnabled
export const screen = $state({ real: !!document.fullscreenElement, fake: false })
document.addEventListener('fullscreenchange', () => (screen.real = !!document.fullscreenElement))
export function toggleFull() {
  if (!realFull) screen.fake = !screen.fake
  else if (document.fullscreenElement) document.exitFullscreen().catch(() => undefined)
  else document.documentElement.requestFullscreen().catch(() => undefined)
}
