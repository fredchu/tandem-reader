import { readFileSync, existsSync, statSync } from 'node:fs'
import { parse } from 'yaml'
import { Marked } from 'marked'
import { cleanTags, decodeEntities } from './epub.ts'

export type MdDoc = { fm: Record<string, unknown>; body: string }

export function readMd(path: string): MdDoc {
  const raw = readFileSync(path, 'utf8').replace(/^﻿/, '')
  const m = raw.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?/)
  if (!m) return { fm: {}, body: raw }
  let fm: Record<string, unknown> = {}
  try {
    fm = parse(m[1]) ?? {}
  } catch {
    fm = {}
  }
  return { fm, body: raw.slice(m[0].length) }
}

// 圖片在地化（選用）：md 來源設 images 資料夾時，map.json 記「原網址 → 檔名」，文章裡的遠端圖片改讀這份本機檔
let imgMap: Record<string, string> = {}
let imgMapAt = 0
export function imageMap(dir: string | null) {
  if (!dir) return imgMap
  const f = `${dir}/map.json`
  try {
    const t = statSync(f).mtimeMs
    if (t !== imgMapAt) {
      imgMap = JSON.parse(readFileSync(f, 'utf8'))
      imgMapAt = t
    }
  } catch {
    // 還沒同步圖片
  }
  return imgMap
}

const marked = new Marked({ gfm: true, breaks: false })
// 刪除線只認兩個波浪號：中文常用單個 ~ 表示範圍（+2~2.5%、+3~6%），GFM 預設會把兩個範圍之間整段劃掉
marked.use({
  tokenizer: {
    del(src) {
      const m = /^~~(?=[^\s~])([\s\S]*?[^\s~])~~(?!~)/.exec(src)
      if (m) return { type: 'del', raw: m[0], text: m[1], tokens: this.lexer.inlineTokens(m[1]) }
      return undefined
    },
  },
})

// 優先取二、三級標題；沒有時，至少兩個一級標題才形成目錄
export function addHeadingIds(html: string) {
  const heading = /<h([1-6])\b((?:"[^"]*"|'[^']*'|[^'">])*)>([\s\S]*?)<\/h\1\s*>/gi
  const headings = [...html.matchAll(heading)]
  const levels = headings.some((m) => m[1] === '2' || m[1] === '3') ? ['2', '3']
    : headings.filter((m) => m[1] === '1').length >= 2 ? ['1'] : []
  const idAttr = /(?:^|\s)id\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/i
  // 只收標籤裡的 id：內文提到 id=sec-1 不算
  const used = new Set([...html.matchAll(/<[a-z][^>]*?\sid\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/gi)].map((m) => decodeEntities(m[1] ?? m[2] ?? m[3])))
  const subs: { title: string; id: string }[] = []
  let seq = 0
  html = html.replace(heading, (tag, level: string, attrs: string, text: string) => {
    if (!levels.includes(level)) return tag
    // 只有圖片或空白的標題（剪藏常見的橫幅）不進目錄
    const title = decodeEntities(text.replace(/<[^>]+>/g, '')).trim()
    if (!title) return tag
    const existing = attrs.match(idAttr)
    let id = existing ? decodeEntities(existing[1] ?? existing[2] ?? existing[3]) : ''
    if (!existing) {
      do { id = `sec-${++seq}` } while (used.has(id))
      used.add(id)
    }
    subs.push({ title, id })
    return existing ? tag : `<h${level}${attrs} id="${id}">${text}</h${level}>`
  })
  return { html, subs }
}

export function renderMd(body: string, imgDir: string | null) {
  const map = imageMap(imgDir)
  const src = body
    // Obsidian 雙鏈：[[目標|顯示]] → 顯示文字
    .replace(/!\[\[([^\]]+)\]\]/g, '')
    .replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/g, '$2')
    .replace(/\[\[([^\]]+)\]\]/g, '$1')
  // HTML 註解看不到，也不該讓註解裡的標題進目錄。要在清理之前拿掉：拿掉後前後的字會接起來
  let html = cleanTags((marked.parse(src) as string).replace(/<!--[\s\S]*?-->/g, ''))
  html = html
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<(iframe|object|embed|form)[\s\S]*?(<\/\1>|\/>)/gi, '')
    .replace(/<\/?(script|form|meta|base|iframe|object|embed)\b[^>]*>/gi, '')
    .replace(/<img([^>]*?)src="([^"]+)"([^>]*)>/gi, (_m, a: string, url: string, b: string) => {
      const u = url.replace(/&amp;/g, '&')
      const local = map[u]
      const s = local ? `/api/img/${encodeURIComponent(local)}` : u
      return `<img${a}src="${s}"${b} loading="lazy" decoding="async" referrerpolicy="no-referrer">`
    })
    .replace(/<a\s+href="(https?:[^"]+)"/gi, '<a href="$1" target="_blank" rel="noopener"')
  // 所有改寫做完再清一次：清理一定是最後一步，改寫拼出來的東西也要過一遍
  return cleanTags(addHeadingIds(html).html)
}

export function mdTitle(doc: MdDoc, file: string) {
  const t = doc.fm.title
  if (typeof t === 'string' && t.trim()) return t.trim()
  const h = doc.body.match(/^#\s+(.+)$/m)?.[1]
  if (h) return h.trim()
  return file.replace(/^.*\//, '').replace(/\.md$/i, '')
}

export function imgFile(dir: string | null, name: string) {
  if (!dir || name.includes('/') || name.includes('..')) return null
  const f = `${dir}/${name}`
  return existsSync(f) ? f : null
}
