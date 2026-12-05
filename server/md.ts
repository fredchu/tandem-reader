import { readFileSync, existsSync, statSync } from 'node:fs'
import { parse } from 'yaml'
import { Marked } from 'marked'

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

// 圖片在地化：Pro 同步時把遠端圖片抓成一份，map.json 記「原網址 → 檔名」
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

export function renderMd(body: string, imgDir: string | null) {
  const map = imageMap(imgDir)
  const src = body
    // Obsidian 雙鏈：[[目標|顯示]] → 顯示文字
    .replace(/!\[\[([^\]]+)\]\]/g, '')
    .replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/g, '$2')
    .replace(/\[\[([^\]]+)\]\]/g, '$1')
  let html = marked.parse(src) as string
  html = html
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/\son\w+\s*=\s*("[^"]*"|'[^']*')/gi, '')
    .replace(/<img([^>]*?)src="([^"]+)"([^>]*)>/gi, (_m, a: string, url: string, b: string) => {
      const u = url.replace(/&amp;/g, '&')
      const local = map[u]
      const s = local ? `/api/img/${encodeURIComponent(local)}` : u
      return `<img${a}src="${s}"${b} loading="lazy" decoding="async" referrerpolicy="no-referrer">`
    })
    .replace(/<a\s+href="(https?:[^"]+)"/gi, '<a href="$1" target="_blank" rel="noopener"')
  return html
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
