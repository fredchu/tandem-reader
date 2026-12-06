// 書的評分：向 Hardcover 查（要通行碼；沒設就整個關掉）。查到的存進 catalog.db，30 天重查一次
import type { Dbs } from './db.ts'

const API = 'https://api.hardcover.app/v1/graphql'
const DAY = 86_400_000

export const isbnOf = (identifier: string) => identifier.replace(/-/g, '').match(/97[89]\d{10}/)?.[0] ?? null
const latin = (s: string) => (s.match(/[A-Za-z][A-Za-z.'-]*/g) ?? []).join(' ')
const norm = (s: string) => s.toLowerCase().replace(/[\p{P}\p{S}\s]/gu, '')

// 搜尋用的書名（去掉副標與書店加的括號）與作者（中文書常附原文名，有就用原文名）
export function searchTerms(title: string, author: string) {
  const t = title.split(/[:：（(【_]/)[0].trim()
  const a = latin(author) || (author.split(/[;；、,，]/)[0] ?? '').trim()
  return { title: t, query: `${t} ${a}`.trim() }
}

// 搜尋結果的書名要對得上，免得把別本書的評分掛上來
export function sameTitle(a: string, b: string) {
  const x = norm(a)
  const y = norm(b)
  if (!x || !y) return false
  return y.includes(x.slice(0, 10)) || x.includes(y.slice(0, 10))
}

// 書有英文作者名時，搜尋結果的作者也要有其中一個字（書名撞名時靠這個擋）；只有中文名就不比
export function sameAuthor(author: string, names: string[]) {
  const words = latin(author).toLowerCase().split(' ').filter((w) => w.length >= 3)
  if (!words.length) return true
  const hay = names.join(' ').toLowerCase()
  return words.some((w) => hay.includes(w))
}

type Found = { rating: number; count: number; slug: string | null }

class AuthError extends Error {}

async function gql(token: string, query: string, variables: Record<string, unknown>) {
  // 免費方案每分鐘 60 次
  await new Promise((r) => setTimeout(r, 1100))
  const res = await fetch(API, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      authorization: /^bearer /i.test(token) ? token : `Bearer ${token}`,
      'User-Agent': 'TandemReader (self-hosted)',
    },
    body: JSON.stringify({ query, variables }),
    signal: AbortSignal.timeout(30_000),
  })
  if (res.status === 401 || res.status === 403) throw new AuthError(`Hardcover 拒絕通行碼（${res.status}）`)
  if (!res.ok) throw new Error(`Hardcover 回 ${res.status}`)
  const j = (await res.json()) as { data?: any; errors?: { message: string }[] }
  if (j.errors?.length) throw new Error(`Hardcover：${j.errors[0].message}`)
  return j.data
}

async function lookup(token: string, v: { title: string; author: string; identifier: string }): Promise<Found | null> {
  const isbn = isbnOf(v.identifier ?? '')
  if (isbn) {
    const d = await gql(token, 'query($i:String!){editions(where:{isbn_13:{_eq:$i}},limit:1){book{rating ratings_count slug}}}', { i: isbn })
    const b = d?.editions?.[0]?.book
    if (b) return { rating: Number(b.rating ?? 0), count: Number(b.ratings_count ?? 0), slug: b.slug ?? null }
  }
  const { title, query } = searchTerms(v.title ?? '', v.author ?? '')
  if (!title) return null
  const d = await gql(token, 'query($q:String!){search(query:$q,query_type:"Book",per_page:3){results}}', { q: query })
  for (const hit of d?.search?.results?.hits ?? []) {
    const doc = hit.document ?? {}
    const titleOk = sameTitle(title, doc.title ?? '') || sameTitle(latin(title), doc.title ?? '')
    if (titleOk && sameAuthor(v.author ?? '', doc.author_names ?? [])) {
      return { rating: Number(doc.rating ?? 0), count: Number(doc.ratings_count ?? 0), slug: doc.slug ?? null }
    }
  }
  return null
}

let running = false

// 補查沒有評分、或超過 30 天沒更新的電子書。一次跑完要幾分鐘（每秒不到一次）
export async function updateRatings(db: Dbs, token: string | null) {
  if (!token || running) return
  running = true
  let done = 0
  try {
    const rows = db.catalog
      .prepare(
        `select v.id, v.title, v.author, v.identifier from versions v left join ratings r on r.id = v.id
         where v.kind = 'epub' and (r.id is null or r.fetched < ?)`,
      )
      .all(Date.now() - 30 * DAY) as { id: string; title: string; author: string; identifier: string }[]
    const put = db.catalog.prepare('insert or replace into ratings (id, rating, count, slug, fetched) values (?, ?, ?, ?, ?)')
    for (const v of rows) {
      let f: Found | null
      try {
        f = await lookup(token, v)
      } catch (e) {
        if (e instanceof AuthError) throw e
        console.warn('評分查詢失敗', v.title, (e as Error).message)
        continue
      }
      put.run(v.id, f?.rating ?? null, f?.count ?? 0, f?.slug ?? null, Date.now())
      done++
    }
    if (rows.length) console.log(`評分：查了 ${done}／${rows.length} 本`)
  } catch (e) {
    console.error('評分更新中止：', (e as Error).message)
  } finally {
    running = false
  }
}
