import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { createServer } from 'node:net'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, renameSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { marksBook, footnoteChapter } from './fixtures/marks-book.ts'
import { htmlMarkIndex } from '../server/marks.ts'
import { chapterText } from '../server/search.ts'
import { indexWords } from '../shared/mark-index.ts'
import { s2t } from '../server/share-page.ts'
import { privateBook, readEntry, forget } from '../server/epub.ts'

const html = '<p>互联网。said COVID-19 A股 第3章 2025年 中<em>文</em> 數據 apple</p>'
test('純文字沿用畫線規則，行內不中斷', () => {
  for (const h of [html, footnoteChapter]) {
    const { raw, exact } = chapterText(h)
    assert.equal(exact, 1)
    assert.equal(indexWords(raw), htmlMarkIndex(h).T)
  }
  assert.equal(chapterText('<p>中<em>文</em></p><p>下一段</p>').raw.trim(), '中文\n下一段')
})

test('索引讀取與閱讀器使用不同的檔案控制代碼', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'private-book-')), path = join(dir, 'book.epub')
  t.after(async () => { await forget(path); rmSync(dir, { recursive: true }) })
  writeFileSync(path, marksBook([html]))
  const read = () => readEntry(path, 'OPS/c0.xhtml')
  const original = await read(), book = await privateBook(path)
  rmSync(path)
  assert.deepEqual(await book.read('OPS/c0.xhtml'), original)
  assert.deepEqual(await read(), original)
  await book.close()
  assert.deepEqual(await read(), original)
})

test('實際掃描、查詢、權限、配對與換版', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'text-search-')), data = join(dir,'data'), library = join(dir,'library')
  mkdirSync(data); mkdirSync(library)
  const file = join(library,'post.md'), vtt = join(library,'sound.vtt')
  writeFileSync(file, '---\ntitle: Article\n---\n獨家文章 台湾 filterword')
  writeFileSync(join(library,'book.epub'), marksBook([html, '<p>破損章節</div>', ...['台灣','臺灣','台湾'].map(x => `<p>${x} filterword</p>`), ...Array(305).fill('<p>filterword filterword</p>')]))
  writeFileSync(join(library,'aligned.md'), '配對正確，只有文章有這段。')
  writeFileSync(join(library,'aligned.mp3'), 'audio')
  writeFileSync(join(library,'aligned.vtt'), 'WEBVTT\n\n00:00:00.000 --> 00:00:02.000\n配對正確\n\n00:00:02.000 --> 00:00:03.000\n額外旁白\n')
  writeFileSync(join(library,'sound.mp3'), 'audio')
  writeFileSync(vtt, 'WEBVTT\n\n00:00:01.000 --> 00:00:04.000\n開場白\n\n00:00:12.500 --> 00:00:20.000\n逐字稿內容完全不同 filterword\n')
  const port = createServer(); port.listen(0,'127.0.0.1'); await once(port,'listening')
  const addr = port.address(); assert.ok(addr && typeof addr !== 'string'); port.close(); await once(port,'close')
  const config = join(dir,'config.yaml')
  writeFileSync(config, JSON.stringify({ password:'secret', users:{ alice:'a', bob:'b' }, sources:['md','epub','audio'].map(type => ({ type, path:library, label:type })) }))
  const child = spawn(process.execPath, ['--experimental-strip-types','server/main.ts'], { env:{ PATH:process.env.PATH, HOME:dir, TANDEM_DATA:data, TANDEM_CONFIG:config, HOST:'127.0.0.1', PORT:String(addr.port), TANDEM_SMB_CACHE_SETTLE_MS:'20' }, stdio:['ignore','pipe','pipe'] })
  let log = '', cookie = ''
  for (const stream of [child.stdout,child.stderr]) stream.on('data', b => { log += b })
  t.after(async () => {
    if (child.exitCode === null && !child.signalCode) { const done = once(child,'close'); child.kill(); await done }
    rmSync(dir,{ recursive:true, force:true })
  })
  const request = (path:string, method='GET', body?:unknown, login='alice') => fetch(`http://127.0.0.1:${addr.port}${path}`, { method, headers:{ 'Tailscale-User-Login':login, cookie, 'content-type':'application/json' }, body:JSON.stringify(body) })
  async function api(path:string, method='GET', body?:unknown): Promise<any> {
    const r = await request(path,method,body)
    assert.equal(r.status,200,`${path}: ${await r.clone().text()} ${log}`)
    return r.json()
  }
  async function until(check: () => Promise<boolean>) {
    for (let i=0;i<500;i++) {
      if (child.exitCode !== null) assert.fail(log)
      if (await check()) return
      await delay(30)
    }
    assert.fail(log)
  }
  await until(async () => log.includes('tandem listening'))
  const route = '/api/search/text?q=', find = (q:string, extra='') => api(route+encodeURIComponent(q)+extra)
  for (const [login,status] of [['',403],['outsider',403],['alice',401]] as const) {
    const r = await request(route+'apple','GET',undefined,login)
    assert.equal(r.status,status); assert.doesNotMatch(await r.text(),/apple/)
  }
  cookie = (await request('/api/login','POST',{ password:'secret' })).headers.get('set-cookie')!.split(';')[0]
  assert.equal((await request('/s/abcdef123456/search')).status,404)
  await until(async () => {
    const { scan, count } = await api('/api/status')
    return count && !scan.running
  })
  const [book] = await api('/api/search?q=Marks')
  assert.ok((await find('apple')).indexing)
  assert.match(JSON.stringify(await api(`/api/doc/${book.id}/0`)), /apple/)
  await until(async () => { const r = await find('apple'); return !r.indexing && r.hits.length === 1 })
  const aligned = await find('配對正確','&audio=1')
  assert.deepEqual(aligned.hits.map((h:any) => [h.kind,h.sec]), [['md',null]])
  assert.equal((await find('額外旁白')).hits.length,0)
  assert.equal((await request(route+'apple')).headers.get('cache-control'),'private, no-store')
  const first = (await find('apple','&s2t=0')).hits[0]
  assert.deepEqual(Object.keys(first).sort(),'id kind title author source hasAudio ch chapterTitle chapterCount off frac sec before match after'.split(' ').sort())
  assert.equal(first.off,htmlMarkIndex(html).T.indexOf('apple'))
  assert.equal(first.sec,null)
  await api('/api/settings/'+first.id,'PUT',{ s2t:true })
  const converted = (await find('apple','&s2t=0')).hits[0]
  assert.equal(converted.off,htmlMarkIndex(html,s2t).T.indexOf('apple')); assert.notEqual(converted.off,first.off)
  assert.equal((await (await request(route+'apple&s2t=0','GET',undefined,'bob')).json()).hits[0].off, first.off)
  await api('/api/settings/'+first.id,'PUT',{ s2t:false })
  for (const q of ['台灣','臺灣','台湾']) assert.deepEqual((await find(q,'&source=epub')).hits.map((h:any)=>h.match).sort(),['台灣','臺灣','台湾'].sort())
  for (const q of ['數據','COVID-19','covid19','covid 19','A股','第3章','2025年','中文','APPLE','apple 中文','%apple','"apple"','(apple*)']) assert.equal((await find(q)).hits.length,1,q)
  for (const q of ['ai','apple 台灣','apple OR fake','資料']) assert.equal((await find(q)).hits.length,0,q)
  for (const q of ['中','apple a','%','"']) assert.deepEqual(await find(q),{ hits:[], tooShort:true })
  for (const q of ['a'.repeat(101),'ab&limit=0','ab&limit=51','ab&limit=x','ab&ids='+Array(301).fill('a').join(','),'ab&s2t=2','ab&audio=0']) assert.equal((await request(route+q)).status,400)
  const broken = (await find('破損')).hits[0]
  assert.equal(broken.off,null); assert.equal(typeof broken.frac,'number')
  const md = (await find('獨家')).hits[0], audio = (await find('逐字稿')).hits[0]
  assert.equal(audio.sec,12.5); assert.equal(audio.kind,'audio')
  const many = await find('filterword')
  assert.ok(many.more); assert.equal(many.hits.filter((h:any) => h.id === first.id).length,3)
  for (const filter of ['source=md','ids='+md.id,'audio=1']) assert.equal((await find('filterword','&limit=1&'+filter)).hits[0].id,filter==='audio=1'?audio.id:md.id)
  assert.deepEqual(await api('/api/search?q=Article'),[{ id:md.id, kind:'md', title:'Article', author:'', lang: (await api('/api/item/'+md.id)).lang, sourceLabel:'md' }])
  await api('/api/pairs','POST',{ text:md.id,audio:audio.id })
  await until(async () => !(await find('逐字稿')).indexing)
  renameSync(vtt,vtt+'.bak')
  const paired = await find('逐字稿')
  assert.deepEqual(paired.hits.map((h:any)=>[h.id,h.sec]),[[md.id,12.5]])
  assert.equal((await find('獨家')).hits.length,0)
  renameSync(vtt+'.bak',vtt)
  await api('/api/pairs/'+audio.id,'DELETE')
  await until(async () => (await find('獨家')).hits.length === 1)
  assert.equal((await find('逐字稿')).hits[0].id,audio.id)
  writeFileSync(file,'改版之後的新文章')
  await api('/api/rescan','POST'); await until(async () => (await find('改版')).hits.length === 1)
  assert.equal((await find('獨家')).hits.length,0)
  renameSync(library,library+'.bak'); await api('/api/rescan','POST')
  await until(async () => !!(await api('/api/status')).scan.error)
  assert.equal((await find('改版')).hits.length,1)
  renameSync(library+'.bak',library); rmSync(file); await api('/api/rescan','POST')
  await until(async () => !(await find('改版')).hits.length)
})
