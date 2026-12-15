// 訪客模式：分享網址打開時，伺服器在頁面放 <meta name="tandem-guest" content="<分享碼>">。
// 不 import 任何專案模組：別的模組一載入就要靠它決定要不要動作（存進度、建播放器、讀主站偏好）
const meta = typeof document === 'undefined' ? null : document.querySelector('meta[name="tandem-guest"]')?.getAttribute('content')
export const guestCode: string | null = meta && /^[A-Za-z0-9_-]{22}$/.test(meta) ? meta : null
