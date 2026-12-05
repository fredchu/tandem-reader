// 伺服器與瀏覽器共用的文字規則。兩邊算法一樣，位置才對得上。

export type Cue = { start: number; end: number; text: string }

export const isWord = (ch: string) => /[\p{L}\p{N}]/u.test(ch)

// 正規化：只留字母、文字、數字，轉小寫
export function norm(s: string) {
  let out = ''
  for (const ch of s) if (isWord(ch)) out += ch.toLowerCase()
  return out
}

export function parseVtt(txt: string): Cue[] {
  const out: Cue[] = []
  const toSec = (s: string) => {
    const p = s.split(':')
    const [h, m, r] = p.length === 3 ? p : ['0', ...p]
    return +h * 3600 + +m * 60 + parseFloat(r.replace(',', '.'))
  }
  for (const block of txt.replace(/\r/g, '').split(/\n\s*\n/)) {
    const m = block.match(/((?:\d+:)?\d+:\d+[.,]\d+)\s*-->\s*((?:\d+:)?\d+:\d+[.,]\d+)[^\n]*\n([\s\S]+)/)
    if (m) out.push({ start: toSec(m[1]), end: toSec(m[2]), text: m[3].trim() })
  }
  return out
}

// 顯示用標題：拿掉合成引擎字尾等雜訊
export function cleanTitle(t: string) {
  return t
    .replace(/\s*(CosyVoice|CozyVoice|cosyvoice)\s*$/i, '')
    .replace(/\s*[|｜]\s*Pentimetrics\s*:\s*The Trace\s*$/i, '')
    .trim()
}

// 配對用標題：只比字和數字
export function titleKey(t: string) {
  return norm(cleanTitle(t))
}

export function cjkRatio(s: string) {
  let c = 0
  let w = 0
  for (const ch of s) {
    if (!isWord(ch)) continue
    w++
    if (/[㐀-鿿豈-﫿]/.test(ch)) c++
  }
  return w ? c / w : 0
}

// 粗對齊：每段聲音落在哪一章（純文字比對）。回傳每章的 [第一段, 最後一段+1)
export function coarseAlign(cues: Cue[], chapters: string[]) {
  const offsets: number[] = []
  let T = ''
  for (const c of chapters) {
    offsets.push(T.length)
    T += norm(c)
  }
  const chOf = (k: number) => {
    let lo = 0
    let hi = offsets.length - 1
    let ans = 0
    while (lo <= hi) {
      const mid = (lo + hi) >> 1
      if (offsets[mid] <= k) {
        ans = mid
        lo = mid + 1
      } else hi = mid - 1
    }
    return ans
  }
  const WINDOW = 60000
  let pos = 0
  let hit = 0
  const cueCh: number[] = []
  let last = 0
  for (const c of cues) {
    const n = norm(c.text)
    let k = -1
    if (n.length) {
      k = T.indexOf(n, pos)
      if (k > pos + WINDOW) k = -1
      if (k < 0 && n.length >= 12) {
        const h = T.indexOf(n.slice(0, 10), pos)
        if (h >= 0 && h <= pos + WINDOW) k = h
      }
    }
    if (k >= 0) {
      hit++
      last = chOf(k)
      pos = k + Math.max(1, Math.min(n.length, 10))
    }
    cueCh.push(last)
  }
  const ranges: [number, number][] = chapters.map(() => [0, 0])
  let i = 0
  for (let ch = 0; ch < chapters.length; ch++) {
    const a = i
    while (i < cueCh.length && cueCh[i] === ch) i++
    ranges[ch] = [a, i]
  }
  // 理論上 cueCh 遞增；若有回頭的（對錯），歸到前一章結尾
  if (i < cueCh.length) ranges[chapters.length - 1][1] = cueCh.length
  return { ranges, rate: cues.length ? hit / cues.length : 0 }
}

// 簡體判斷：常見簡繁成對的字，簡體出現得比繁體多就算簡體書
const SIMP = '这们说时会对发国个来过还没么现经进动问实开关长头点体书学东车门见无从为业专'
const TRAD = '這們說時會對發國個來過還沒麼現經進動問實開關長頭點體書學東車門見無從為業專'
export function isSimplified(s: string) {
  let a = 0
  let b = 0
  for (const ch of s) {
    if (SIMP.includes(ch)) a++
    else if (TRAD.includes(ch)) b++
  }
  return a > 20 && a > b * 2
}
