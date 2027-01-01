import test from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { inflateSync } from 'node:zlib'
import { createHash } from 'node:crypto'
import Database from 'better-sqlite3'
import { indexWords } from '../shared/mark-index.ts'
import { s2t } from '../server/share-page.ts'

for (const enabled of [false, true]) test(`意思搜尋：${enabled ? '啟用' : '缺少通行碼'}`, async t => {
  const dir = mkdtempSync(join(tmpdir(), 'meaning-'))
  const token = 'test-only-credential'
  const requests: any[] = []
  let hits: unknown[] = []
  const service = createServer(async (req, res) => {
    let data = ''
    for await (const chunk of req) data += chunk
    const body = JSON.parse(data)
    requests.push({ path: req.url, method: req.method, auth: req.headers.authorization, body })
    if (body.q === 'timeout') return
    res.end(JSON.stringify({ hits, token }))
  })
  service.listen(0, '127.0.0.1'); await once(service, 'listening')
  const address = service.address(); assert.ok(address && typeof address !== 'string')
  const meaning = { url: `http://127.0.0.1:${address.port}/`, token: enabled ? token : undefined }
  writeFileSync(join(dir,'tandem.yaml'), JSON.stringify({ meaning, password:'test', sources:['md','audio'].map(type => ({ type, path:dir, label:type })) }))
  writeFileSync(join(dir,'sample.md'), '互联网𠀀🌊。   台湾的故事\n\n下一段')
  writeFileSync(join(dir,'sound.mp3'), 'audio')
  writeFileSync(join(dir,'sound.vtt'), 'WEBVTT\n\n00:00:01.000 --> 00:00:04.000\n前言\n\n00:00:12.500 --> 00:00:20.000\n第二句\n')
  const child = spawn(process.execPath, ['--experimental-strip-types','server/main.ts'], { env: { PATH:process.env.PATH, HOME:dir, TANDEM_DATA:dir, PORT:'0', TANDEM_SMB_CACHE_SETTLE_MS:'20' } })
  let log = '', cookie = ''
  for (const stream of [child.stdout, child.stderr]) stream.on('data', b => { log += b })
  t.after(async () => {
    service.close(); service.closeAllConnections()
    if (child.exitCode === null && !child.signalCode) { const done = once(child,'close'); child.kill(); await done }
    rmSync(dir, { recursive:true, force:true })
    assert.ok(!log.includes(token))
  })
  for (let i=0;i<400 && !log.includes('tandem listening') && child.exitCode === null;i++) await delay(30)
  const base = log.match(/tandem listening on (http:\/\/\S+)/)?.[1]
  assert.ok(base)
  const get = (path:string) => fetch(`${base}/api/search/${path}`, { headers:{ cookie } })
  async function api(path:string) {
    const r = await get(path)
    assert.equal(r.status,200); assert.equal(r.headers.get('cache-control'),'private, no-store')
    const text = await r.text(); assert.ok(!text.includes(token))
    return JSON.parse(text)
  }
  const route = 'meaning?q=story'
  for (const path of ['books','raw/missing',route]) {
    assert.equal((await get(path)).status,401)
    assert.equal((await fetch(`${base}/s/abcdef123456/search/${path}`)).status,404)
  }
  const login = await fetch(`${base}/api/login`, { method:'POST', headers:{ 'content-type':'application/json' }, body:JSON.stringify({ password:'test' }) })
  cookie = login.headers.get('set-cookie')!.split(';')[0]
  assert.equal((await get(route+'&limit=21')).status,400)
  assert.equal((await get('raw/missing')).status,404)
  if (!enabled) {
    assert.deepEqual(await api(route), { hits:[], state:'unset' })
    assert.equal(requests.length,0); return
  }
  let list = await api('books')
  for (let i=0;i<300 && (!list.ready || list.books.length !== 2);i++) { await delay(30); list = await api('books') }
  assert.equal(list.ready,true); assert.equal(list.books.length,2)
  const db = new Database(join(dir,'search.db'), { readonly:true })
  t.after(() => db.close())
  const rows = db.prepare('select id,fingerprint,kind,raw from books join chapters using(id)').all() as any[]
  const positions = []
  for (const { id, fingerprint, raw, kind } of rows) {
    const sig = createHash('sha256').update(fingerprint).digest('hex').slice(0,16)
    assert.ok(list.books.some((b:any) => b.id === id && b.sig === sig))
    const text = inflateSync(raw).toString()
    assert.deepEqual(await api('raw/'+id), { id, sig, chapters:[[0,text]] })
    const start = text.indexOf(kind === 'md' ? '台湾' : '第二句')
    const a = [...text.slice(0,start)].length - 1
    positions.push({ id, sig, ch:0, a, b:[...text].length, score:0.9 })
  }
  const article = positions.find(p => p.id === rows.find(r => r.kind === 'md').id)!
  const audio = positions.find(p => p !== article)!
  const text = inflateSync(rows.find(r => r.kind === 'md').raw).toString()
  await fetch(`${base}/api/settings/${article.id}`, { method:'PUT', headers:{ cookie, 'content-type':'application/json' }, body:'{"s2t":true}' })
  hits = [null, {}, ...[{ sig:'wrong' },{ ch:9 },{ a:-1 },{ b:999 },{ a:'1' },{ score:'1' },{ id:42 }].map(bad => ({ ...article,...bad })), article, audio]
  const result = await api(route+'&s2t=0')
  assert.equal(result.state,'ok'); assert.equal(result.hits.length,2)
  const [first, second] = result.hits
  assert.equal(first.before,''); assert.equal(first.match,'')
  assert.equal(first.after,s2t(text.slice(text.indexOf('台湾')).replace(/\n/g,' ')))
  assert.equal(first.off,indexWords(s2t(text.slice(0,text.indexOf('台湾')))).length)
  // 從半句開始的段落，跳到下一句
  const saved = hits
  hits = [{ ...article, a: 1 }]
  assert.equal((await api('meaning?q=half')).hits[0].after.trim(), first.after.trim())
  hits = saved
  assert.equal(first.frac,text.indexOf('台湾')/text.length); assert.equal(second.sec,12.5)
  assert.deepEqual(requests[0], { path:'/find', method:'POST', auth:`Bearer ${token}`, body:{ q:'story', limit:10 } })
  await api(route+'&source=md&limit=20'); assert.deepEqual(requests.at(-1).body.ids,[article.id])
  await api(route+'&audio=1'); assert.deepEqual(requests.at(-1).body.ids,[audio.id])
  await api(route+'&ids=missing,'+article.id); assert.deepEqual(requests.at(-1).body.ids,[article.id])
  const before = Date.now()
  assert.deepEqual(await api('meaning?q=timeout'), { state:'down', hits:[] })
  assert.ok(Date.now()-before >= 7900)
  const count = requests.length
  assert.equal((await api(route)).state,'down'); assert.equal(requests.length,count)
})
