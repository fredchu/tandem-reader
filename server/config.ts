import { readFileSync, existsSync, mkdirSync } from 'node:fs'
import { parse } from 'yaml'

export type Source =
  | { type: 'epub'; path: string; label?: string }
  | { type: 'md'; path: string; label?: string }
  | { type: 'audio'; path: string; label?: string; kind?: 'book' | 'article' }

export type Config = {
  dataDir: string
  port: number
  host: string
  password: string | null
  cfPort: number | null
  accessTeam: string | null
  accessAud: string | null
  users: Record<string, string> | null
  pairEditors: string[] | null
  defaultUser: string
  sources: Source[]
  images: string | null
  publicBase: string | null
  shareStripDomains: string[]
  backupDir: string | null
  scanHour: number
  meaning?: { url: string; token: string }
  hardcoverToken: string | null
  sourceCovers: Record<string, string>
}

// 預設零設定：只要有 TANDEM_LIBRARY（放 EPUB 的資料夾）就能用
// 配對全家共用：設了 pairEditors 就只有名單上的人能改，其他人只能看
export function canEditPairs(cfg: Pick<Config, 'pairEditors'>, user: string) {
  return !cfg.pairEditors || cfg.pairEditors.includes(user)
}

export function loadConfig(): Config {
  const dataDir = process.env.TANDEM_DATA ?? './data'
  mkdirSync(dataDir, { recursive: true })
  const file = process.env.TANDEM_CONFIG ?? `${dataDir}/tandem.yaml`
  let y: Partial<Config> & { sources?: Source[] } = {}
  if (existsSync(file)) y = parse(readFileSync(file, 'utf8'), { prettyErrors: false }) ?? {}
  const sources = y.sources ?? (process.env.TANDEM_LIBRARY ? [{ type: 'epub' as const, path: process.env.TANDEM_LIBRARY }] : [])
  const url = typeof y.meaning?.url === 'string' && y.meaning.url.trim().replace(/\/+$/, '')
  const token = typeof y.meaning?.token === 'string' && y.meaning.token.trim()
  return {
    meaning: url && token ? { url, token } : undefined,
    dataDir,
    port: Number(process.env.PORT ?? y.port ?? 8890),
    host: process.env.HOST ?? y.host ?? '127.0.0.1',
    password: process.env.TANDEM_PASSWORD ?? y.password ?? null,
    // Cloudflare Tunnel 專用埠：這個埠只相信 Cloudflare Access 帶來的信箱
    cfPort: process.env.TANDEM_CF_PORT ? Number(process.env.TANDEM_CF_PORT) : (y.cfPort ?? null),
    // 對外埠要驗 Access 簽名：team 是 https://<名稱>.cloudflareaccess.com，aud 是 Access 應用程式的 AUD 標籤
    accessTeam: (process.env.TANDEM_ACCESS_TEAM ?? y.accessTeam ?? '').replace(/\/$/, '') || null,
    accessAud: process.env.TANDEM_ACCESS_AUD ?? y.accessAud ?? null,
    // 帳號對照：Tailscale 登入名或 Access 信箱 → 使用者代號；沒設＝所有人都是 defaultUser
    users: y.users ?? null,
    // 誰能改配對（使用者代號）；沒設＝每個人都能改
    pairEditors: Array.isArray(y.pairEditors) ? y.pairEditors.map(String) : null,
    defaultUser: y.defaultUser ?? 'me',
    sources,
    images: y.images ?? null,
    // 設成數字之類的不是字串：當成沒設，不讓伺服器開不起來
    publicBase: typeof y.publicBase === 'string' ? y.publicBase.trim().replace(/\/+$/, '') || null : null,
    shareStripDomains: Array.isArray(y.shareStripDomains) ? y.shareStripDomains.filter((d): d is string => typeof d === 'string').map((d) => d.trim()).filter(Boolean) : [],
    backupDir: process.env.TANDEM_BACKUP ?? y.backupDir ?? null,
    scanHour: Number(y.scanHour ?? 3),
    // 書的評分：Hardcover 帳號設定頁產生的通行碼；沒設就不查
    hardcoverToken: process.env.HARDCOVER_TOKEN ?? (y as { hardcoverToken?: string }).hardcoverToken ?? null,
    // 沒有自己封面的文章，用來源的標誌：作者或分類 → 圖檔路徑
    sourceCovers: (y as { sourceCovers?: Record<string, string> }).sourceCovers ?? {},
  }
}
