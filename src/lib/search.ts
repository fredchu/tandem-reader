export type Hit = {
  id: string; title: string; chapterTitle: string; ch: number
  off: number | null; frac: number | null; sec: number | null
  before: string; match: string; after: string
}
export type Results = { hits: Hit[]; indexing?: boolean; more?: boolean; tooShort?: boolean }
export function searchError(offline: boolean) {
  return offline ? '沒有網路，內文搜不到；書名還是可以找' : '內文查詢失敗，請稍後再試'
}

export function status(r: Results) {
  if (r.tooShort) return '每個詞請至少輸入兩個字母、數字或漢字'
  return [r.indexing && '索引還在建', r.more && '還有更多，請加字縮小範圍',
    !r.indexing && !r.hits.length && '內文找不到符合的段落'].filter(Boolean).join('；')
}

export async function searchText(q: string, tab: string, ids: string[], s2t: boolean, signal: AbortSignal,
  request: (url: string, signal: AbortSignal) => Promise<Results>) {
  const params = new URLSearchParams({ q, s2t: s2t ? '1' : '0' })
  if (tab === '能聽的') params.set('audio', '1')
  else if (tab !== '全部' && tab !== '手機裡') params.set('source', tab)
  const result: Results = { hits: [] }
  for (let i = 0; i < (tab === '手機裡' ? ids.length : 1); i += 300) {
    if (tab === '手機裡') params.set('ids', ids.slice(i, i + 300).join(','))
    const r = await request(`/api/search/text?${params}`, signal)
    // 即使取消前已收到回應，也不能讓舊查詢更新畫面。
    signal.throwIfAborted()
    result.hits.push(...r.hits)
    result.indexing ||= r.indexing
    result.more ||= r.more
    result.tooShort ||= r.tooShort
  }
  return result
}

export function canSave(guest: boolean, viewing: boolean) {
  return !guest && !viewing
}
