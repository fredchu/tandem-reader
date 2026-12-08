import { isWord, norm, type Cue } from '../../shared/text'

// 把一個容器裡的文字攤平成「只有字和數字」的字串，並記住每個字在哪個文字節點的第幾格。
// 對齊、畫線位置、閱讀位置都用這套算法數字數，伺服器那邊也一樣。
export type TextIndex = { T: string; nodes: Text[]; ni: Int32Array; off: Int32Array }

function isNoteref(n: Node, root: Element) {
  for (let e = n.parentElement; e && e !== root; e = e.parentElement) {
    if (e.tagName === 'A' || e.tagName === 'a') {
      const t = e.getAttribute('epub:type') ?? ''
      if (e.getAttribute('role') === 'doc-noteref' || /noteref/.test(t)) return true
    }
    if (e.tagName === 'SUP' && e.querySelector('a')) return true
  }
  return false
}

export function buildIndex(root: Element, skip?: string): TextIndex {
  const nodes: Text[] = []
  let T = ''
  const ni: number[] = []
  const off: number[] = []
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode: (n) => {
      const p = n.parentElement
      if (!p || p.closest('script,style,[data-ui]')) return NodeFilter.FILTER_REJECT
      if (skip && p.closest(skip)) return NodeFilter.FILTER_REJECT
      if (isNoteref(n, root)) return NodeFilter.FILTER_REJECT
      return NodeFilter.FILTER_ACCEPT
    },
  })
  for (let n: Node | null; (n = walker.nextNode()); ) {
    const t = n as Text
    const s = t.data
    let used = false
    for (let i = 0; i < s.length; i++) {
      // 用 code point 判斷；罕用字（擴充區）佔兩格，第二格跳過
      const cp = s.codePointAt(i)!
      const ch = String.fromCodePoint(cp)
      if (isWord(ch)) {
        if (!used) {
          nodes.push(t)
          used = true
        }
        T += ch.toLowerCase().length === ch.length ? ch.toLowerCase() : ch
        for (let k = 0; k < ch.length; k++) {
          ni.push(nodes.length - 1)
          off.push(i + k)
        }
      }
      if (cp > 0xffff) i++
    }
  }
  return { T, nodes, ni: Int32Array.from(ni), off: Int32Array.from(off) }
}

export function rangeOf(ix: TextIndex, start: number, end: number): Range | null {
  if (start < 0 || end <= start || end > ix.T.length) return null
  const r = document.createRange()
  r.setStart(ix.nodes[ix.ni[start]], ix.off[start])
  const en = ix.nodes[ix.ni[end - 1]]
  let eo = ix.off[end - 1] + 1
  // 句尾標點一起包進來，畫底色比較完整
  while (eo < en.data.length && !isWord(en.data[eo]) && !/\s/.test(en.data[eo])) eo++
  r.setEnd(en, eo)
  return r
}

// 某個 DOM 位置之前有幾個字（二分搜尋）
export function offsetAt(ix: TextIndex, node: Node, offset: number): number {
  let lo = 0
  let hi = ix.T.length - 1
  let ans = ix.T.length
  const probe = document.createRange()
  while (lo <= hi) {
    const mid = (lo + hi) >> 1
    probe.setStart(ix.nodes[ix.ni[mid]], ix.off[mid])
    probe.collapse(true) // 一定要收成一個點：不然往回移時終點留在原地，範圍被拉長
    // 這個字在點的後面（或就是點）→ 往左找
    if (probe.comparePoint(node, offset) <= 0) {
      ans = mid
      hi = mid - 1
    } else lo = mid + 1
  }
  return ans
}

// 原型的對齊法，改成只在一章裡比、往後找有上限
export function alignCues(ix: TextIndex, cues: Cue[], from: number, to: number) {
  const T = ix.T
  const spans: ([number, number] | null)[] = []
  let pos = 0
  let miss = 0
  const LIMIT = 20000
  for (let i = from; i < to; i++) {
    const n = norm(cues[i].text)
    if (!n) {
      spans.push(null)
      continue
    }
    let k = T.indexOf(n, pos)
    let len = n.length
    if (k > pos + LIMIT) k = -1
    if (k < 0 && n.length >= 12) {
      const h = T.indexOf(n.slice(0, 10), pos)
      const t = h >= 0 ? T.indexOf(n.slice(-10), h) : -1
      if (h >= 0 && h <= pos + LIMIT && t >= 0 && t - h < len * 1.5 + 20) {
        k = h
        len = t + 10 - h
      } else if (h >= 0 && h <= pos + LIMIT) {
        k = h
        len = Math.min(n.length, T.length - h)
      }
    }
    if (k < 0) {
      miss++
      spans.push(null)
      continue
    }
    pos = k + len
    spans.push([k, k + len])
  }
  return { spans, rate: to > from ? 1 - miss / (to - from) : 1 }
}

export function ctxAt(ix: TextIndex, k: number) {
  if (k >= ix.T.length) return ''
  const t = ix.nodes[ix.ni[k]]
  return t.data.slice(ix.off[k], ix.off[k] + 24).trim()
}
