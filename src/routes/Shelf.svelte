<script lang="ts">
  import { onMount } from 'svelte'
  import { getJson, cachedJson, conn, plainError } from '../lib/api'
  import { catNo, stripes, fmtDur } from '../lib/catno'
  import { savedList, recentList } from '../lib/offline'
  import { guestCode } from '../lib/guest'
  import { distinctPassages, searchMeaning, searchError, searchText, status, type Hit, type Meaning } from '../lib/search'
  import { player, now, go, openHit } from '../lib/session.svelte'
  import Icon from '../ui/Icon.svelte'
  import Unfull from '../ui/Unfull.svelte'
  import Refresh from '../ui/Refresh.svelte'
  import { screen, toggleFull } from '../lib/fullscreen.svelte'
  import { prefs, savePrefs } from '../lib/prefs.svelte'
  import { pubLabel } from '../../shared/text'

  type Entry = {
    no?: number | null
    id: string
    kind: string
    title: string
    author: string
    lang: string
    source: string
    category: string | null
    added: number
    cover: boolean
    coverUrl?: string | null
    audio: { id: string; duration: number } | null
    book: boolean
    bilingual: boolean
    imageBook: boolean
    chapters: number
    simplified: boolean
    progress: { ch: number; all: number | null; at: number } | null
    rating: { value: number; count: number } | null
    published: { date: string; prec: string } | null
    pubSort: string | null
  }
  type Lib = { items: Entry[]; scan: { running: boolean; done: number; total: number; step: string; error: string | null } }

  // 評分人數太少的不顯示：幾個人評的平均分看不出好壞
  const MIN_RATINGS = 10
  let lib = $state<Lib | null>(null)
  let err = $state('')
  let offlineOnly = $state(false)
  let checking = $state(true)
  let q = $state(localStorage.getItem('tandem:q') ?? '')
  let tab = $state(localStorage.getItem('tandem:tab') ?? '全部')
  let limit = $state(60)
  let saved = $state(savedList())
  let recent = $state(recentList())
  // 手機裡打得開的：存下來的，加上最近看過自動留下的
  const onDevice = (id: string) => !!(saved[id] || recent[id])

  let hits = $state<Hit[]>([])
  let meaning = $state<Meaning | 'loading' | null>(null)
  const passages = $derived(distinctPassages(meaning && meaning !== 'loading' ? meaning.hits : [], hits))
  let message = $state('')
  const query = $derived(q.trim())
  const searching = $derived(!guestCode && [...query].length >= 2)
  $effect(() => {
    hits = []
    meaning = null
    message = ''
    if (!searching) return
    if (offlineOnly || !navigator.onLine) {
      // 剛打開時先顯示手機裡的書，還不知道有沒有網路，別急著說沒有
      message = checking && navigator.onLine ? '連線中…' : searchError(true)
      return
    }
    const text = query, filter = tab, convert = prefs.s2t
    const ids = filter === '手機裡' ? Object.keys({ ...saved, ...recent }).filter(onDevice) : []
    const controller = new AbortController()
    const { signal } = controller
    message = '查詢中…'
    const timer = setTimeout(async () => {
      try {
        const r = await searchText(text, filter, ids, convert, signal, getJson)
        if (signal.aborted) return
        hits = r.hits
        message = status(r)
      } catch (e) {
        if (!signal.aborted) message = searchError(plainError(e).kind === 'offline')
      }
    }, 300)
    const meaningTimer = [...text.replace(/\s/g, '')].length < 4 ? undefined : setTimeout(async () => {
      meaning = 'loading'
      try {
        const result = await searchMeaning(text, filter, ids, convert, signal, getJson)
        if (!signal.aborted) meaning = result
      } catch {
        if (!signal.aborted) meaning = null
      }
    }, 700)
    return () => { clearTimeout(timer); clearTimeout(meaningTimer); controller.abort() }
  })

  async function load() {
    if (!navigator.onLine) offlineOnly = true
    try {
      lib = await getJson<Lib>('/api/library')
      err = ''
      // 書目是從手機快取拿的＝連不到伺服器：只列存在手機裡、真的打得開的書
      offlineOnly = conn.cached || !navigator.onLine
      if (lib.scan.running) setTimeout(load, 4000)
    } catch (e) {
      const pe = plainError(e)
      if (pe.kind === 'offline') offlineOnly = true
      else err = pe.text
    } finally {
      checking = false
    }
  }
  onMount(() => {
    // 離線優先：先拿手機裡上次的書目馬上顯示（當作沒網路，只列打得開的書），網路回來再換成完整的
    cachedJson<Lib>('/api/library').then((c) => {
      if (c && !lib) {
        lib = c
        offlineOnly = true
      }
    })
    load()
    const f = () => {
      saved = savedList()
      recent = recentList()
    }
    addEventListener('tandem:offline', f)
    // 網路斷了或回來了：重新拿一次書目
    addEventListener('online', load)
    addEventListener('offline', load)
    // 從背景切回來（主畫面 app 常常不會重開）：重新拿一次書目
    const v = () => document.visibilityState === 'visible' && load()
    document.addEventListener('visibilitychange', v)
    return () => {
      removeEventListener('tandem:offline', f)
      removeEventListener('online', load)
      removeEventListener('offline', load)
      document.removeEventListener('visibilitychange', v)
    }
  })

  const tabs = $derived.by(() => {
    if (!lib) return ['全部']
    const count = new Map<string, number>()
    for (const it of lib.items) count.set(it.source, (count.get(it.source) ?? 0) + 1)
    return ['全部', '能聽的', ...[...count.entries()].sort((a, b) => b[1] - a[1]).map(([k]) => k), '手機裡']
  })

  const list = $derived.by(() => {
    if (!lib) return []
    const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean)
    return lib.items
      .filter((it) => {
        if (offlineOnly && !onDevice(it.id)) return false
        if (tab === '能聽的' && !it.audio) return false
        if (tab === '手機裡' && !onDevice(it.id)) return false
        if (tab !== '全部' && tab !== '能聽的' && tab !== '手機裡' && it.source !== tab) return false
        const hay = (it.title + ' ' + it.author + ' ' + (it.category ?? '')).toLowerCase()
        return words.every((w) => hay.includes(w))
      })
      .sort(prefs.shelfSort === 'pub' ? byPub : (a, b) => b.added - a.added)
  })
  // 發表日新的在前，沒日期的排最後；同一天（或書只有年）再照加入時間
  function byPub(a: Entry, b: Entry) {
    if (a.pubSort !== b.pubSort) {
      if (!a.pubSort) return 1
      if (!b.pubSort) return -1
      return a.pubSort < b.pubSort ? 1 : -1
    }
    return b.added - a.added
  }
  function toggleSort() {
    prefs.shelfSort = prefs.shelfSort === 'pub' ? 'added' : 'pub'
    limit = 60
    savePrefs()
  }

  const resume = $derived.by(() => {
    if (!lib || q || tab !== '全部') return []
    return lib.items
      .filter((it) => it.progress && (it.progress.all ?? 0) < 0.995 && (!offlineOnly || onDevice(it.id)))
      .sort((a, b) => b.progress!.at - a.progress!.at)
      .slice(0, 4)
  })

  function setTab(t: string) {
    tab = t
    limit = 60
    localStorage.setItem('tandem:tab', t)
  }
  function setQ(v: string) {
    q = v
    limit = 60
    localStorage.setItem('tandem:q', v)
  }
  // 封面載不到（離線、檔案不見）就改顯示沒有封面的樣子
  let broken = $state<Record<string, boolean>>({})
  function toggleView() {
    prefs.shelfView = prefs.shelfView === 'grid' ? 'list' : 'grid'
    savePrefs()
  }
  const full = $derived(screen.real || screen.fake)
  function onKey(e: KeyboardEvent) {
    if ((e.target as HTMLElement).closest('input,textarea')) return
    if ((e.key === 'f' || e.key === 'F') && !e.metaKey && !e.ctrlKey) toggleFull()
    else if (e.key === 'Escape' && screen.fake) toggleFull()
    else return
    e.preventDefault()
  }
  const pct = (it: Entry) => Math.round((it.progress?.all ?? 0) * 100)
  const ago = (t: number) => {
    const d = (Date.now() - t) / 60000
    if (d < 60) return `${Math.max(1, Math.round(d))} 分鐘前`
    if (d < 1440) return `${Math.round(d / 60)} 小時前`
    return `${Math.round(d / 1440)} 天前`
  }
</script>

{#snippet cover(it: Entry, size: string)}
  <span class="cv {size}" aria-hidden="true">
    {#if it.coverUrl && !broken[it.id]}
      <img src={it.coverUrl} alt="" loading="lazy" decoding="async" onerror={() => (broken[it.id] = true)} />
    {:else}
      <span class="cvph">{#each stripes(it.id) as c}<i style:background={c}></i>{/each}</span>
      {#if size === 'lg'}<span class="cvname">{it.author || it.source}</span>{/if}
    {/if}
  </span>
{/snippet}

<svelte:window onkeydown={onKey} />

<Unfull />

<div class="shelf" class:fake={screen.fake}>
  <header class="top">
    <div class="stripes" aria-hidden="true"><i></i><i></i><i></i></div>
    <div class="bar">
      <h1><span class="zh">並讀</span><span class="en cond">TANDEM</span></h1>
      <Refresh />
      <button onclick={toggleView} aria-label={prefs.shelfView === 'grid' ? '改成清單' : '改成封面牆'} title={prefs.shelfView === 'grid' ? '改成清單' : '改成封面牆'}>
        <Icon name={prefs.shelfView === 'grid' ? 'list' : 'grid'} />
      </button>
      <button onclick={() => go('/pairs')} aria-label="配對有聲書"><Icon name="pair" /></button>
      <button onclick={() => go('/settings')} aria-label="設定"><Icon name="gear" /></button>
      <button onclick={toggleFull} aria-pressed={full} aria-label={full ? '離開全螢幕' : '全螢幕'} title={full ? '離開全螢幕（F）' : '全螢幕（F）'}><Icon name={full ? 'min' : 'max'} /></button>
    </div>
    <div class="find">
      <label class="search">
        <Icon name="search" size={18} />
        <input type="search" placeholder="找書名、作者、內文" maxlength="100" value={q} oninput={(e) => setQ(e.currentTarget.value)} />
      </label>
      <button class="sort" onclick={toggleSort} aria-label={prefs.shelfSort === 'pub' ? '目前照發表日排，點一下改照最近加入' : '目前照最近加入排，點一下改照發表日'} title={prefs.shelfSort === 'pub' ? '改照最近加入排' : '改照發表日排'}>{prefs.shelfSort === 'pub' ? '發表日' : '最近加入'}</button>
    </div>
    <nav class="tabs" aria-label="分類">
      {#each tabs as t}
        <button class:on={tab === t} onclick={() => setTab(t)}>{t}</button>
      {/each}
    </nav>
  </header>

  {#if offlineOnly}
    <p class="banner">{checking ? '連線中，先列出手機裡有的：存下來的和最近看過的。' : '沒有網路，只列出手機裡有的：存下來的和最近看過的。'}</p>
  {/if}
  {#if err}
    <p class="banner">書櫃讀不到。{err} <button class="retry" onclick={load}>重試</button></p>
  {/if}
  {#if lib?.scan.running}
    <p class="banner cond">整理書櫃中 {lib.scan.step} {lib.scan.done}／{lib.scan.total}</p>
  {/if}
  {#if lib?.scan.error}
    <p class="banner">上次整理書櫃沒有完成，書目可能不是最新的。到「設定」可以重新整理。</p>
  {/if}

  {#if resume.length}
    <section class="resume" aria-label="繼續">
      <h2>繼續</h2>
      <div class="cards">
        {#each resume as it (it.id)}
          <a class="jcard" href={`#/r/${it.id}`}>
            <span class="jstripe" aria-hidden="true">{#each stripes(it.id) as c}<i style:background={c}></i>{/each}</span>
            {@render cover(it, 'xs')}
            <span class="jno cond" title="第 {it.no} 本進書庫">{catNo(it.no)}</span>
            <span class="jt">{it.title}</span>
            <span class="jm">{ago(it.progress!.at)}</span>
            <span class="jbar" aria-label={`讀到 ${pct(it)}%`}><i style:width={`${pct(it)}%`}></i></span>
          </a>
        {/each}
      </div>
    </section>
  {/if}

  {#if prefs.shelfView === 'grid'}
  <ul class="wall" aria-label="書櫃">
    {#each list.slice(0, limit) as it (it.id)}
      <li>
        <a class="tile" href={`#/r/${it.id}`}>
          {@render cover(it, 'lg')}
          {#if it.progress}<span class="tapebar"><i style:width={`${pct(it)}%`}></i></span>{/if}
          <span class="tt">{it.title}</span>
          <span class="tm">
            <span class="no cond" title="第 {it.no} 本進書庫">{catNo(it.no)}</span>
            {#if it.audio}<span class="tag a">有聲</span>{/if}
            {#if saved[it.id]}<span class="tag s">已存</span>{/if}
            {#if it.published}<span class="pd cond">{pubLabel(it.published)}</span>{/if}
            {#if it.progress}<span class="p cond">{pct(it)}%</span>{/if}
          </span>
        </a>
      </li>
    {/each}
  </ul>
  {:else}
  <ul class="rack" aria-label="書櫃">
    {#each list.slice(0, limit) as it (it.id)}
      <li>
        <a class="spine" href={`#/r/${it.id}`}>
          <span class="st" aria-hidden="true"></span>
          {@render cover(it, 'sm')}
          <span class="body">
            <span class="l1">
              <span class="no cond" title="第 {it.no} 本進書庫">{catNo(it.no)}</span>
              <span class="t">{it.title}</span>
              {#if it.progress}<span class="p cond">{pct(it)}%</span>{/if}
            </span>
            <span class="l2">
              {#if it.author}<span>{it.author}</span>{/if}
              {#if it.published}<span class="pd cond">{pubLabel(it.published)}</span>{/if}
              {#if it.rating && it.rating.count >= MIN_RATINGS}<span class="tag r" title={`Hardcover：${it.rating.count} 人評分`}>★ {it.rating.value.toFixed(1)}</span>{/if}
              {#if it.audio}<span class="tag a">有聲 {fmtDur(it.audio.duration)}</span>{/if}
              {#if it.bilingual}<span class="tag">中英對照</span>{/if}
              {#if it.simplified}<span class="tag">簡體</span>{/if}
              {#if it.imageBook}<span class="tag">圖片書</span>{/if}
              {#if saved[it.id]}<span class="tag s">已存手機</span>{:else if recent[it.id]}<span class="tag">最近看過</span>{/if}
              {#if tab === '全部'}<span class="src">{it.source}</span>{/if}
            </span>
            {#if it.progress}<span class="tapebar"><i style:width={`${pct(it)}%`}></i></span>{/if}
          </span>
        </a>
      </li>
    {/each}
  </ul>
  {/if}
  {#if list.length > limit}
    <button class="more" onclick={() => (limit += 60)}>再列 60 本（還有 {list.length - limit} 本）</button>
  {/if}
  {#if searching}
    {#snippet rows(items: Hit[])}
      {#each items as hit}
        <button onclick={() => openHit(hit)}>
          <span>{hit.title} · {hit.chapterTitle || `第 ${hit.ch + 1} 章`}</span>
          {hit.before}{#if hit.match}<strong>{hit.match}</strong>{/if}{hit.after}
        </button>
      {/each}
    {/snippet}
    <section class="matches">
      <h2>內文裡找到</h2>
      {@render rows(hits)}
      <p role="status">{message}</p>
    </section>
    {#if meaning === 'loading' || meaning?.state === 'down' || passages.length}
      <section class="matches">
        <h2>意思相近的段落</h2>
        {#if meaning === 'loading'}
          <p role="status">正在找意思相近的段落…</p>
        {:else if meaning?.state === 'down'}
          <p role="status">意思搜尋現在連不上，上面的關鍵字結果不受影響。</p>
        {:else}
          {@render rows(passages)}
        {/if}
      </section>
    {/if}
  {:else if lib && !list.length}
    <p class="banner">{q ? (offlineOnly ? '手機裡沒有符合的書名或作者。' : `找不到「${q}」。`) : offlineOnly && checking ? '連線中…' : tab === '手機裡' || offlineOnly ? '手機裡還沒有存書。連上網後打開一本書，在「顯示」裡按「存下來」，沒網路時就能讀。' : '這一格沒有書。換個分頁看看。'}</p>
  {/if}

  {#if now.id}
    <div class="mini">
      <a href={`#/r/${now.id}`} class="mt">
        <span class="ms" data-state={now.state}></span>
        <span class="mtt">{now.title}</span>
      </a>
      <button onclick={() => player.toggle()} aria-label={now.state === 'playing' ? '暫停' : '播放'}>
        <Icon name={now.state === 'playing' || now.state === 'loading' ? 'pause' : 'play'} />
      </button>
    </div>
  {/if}
</div>

<style>
  .shelf {
    min-height: 100dvh;
    padding-bottom: calc(84px + var(--safe-b));
    padding-left: var(--safe-l);
    padding-right: var(--safe-r);
    color: #fff;
    max-width: 880px;
    margin: 0 auto;
  }
  .top {
    position: sticky;
    top: 0;
    z-index: 5;
    background: var(--tape);
    padding: calc(var(--safe-t) + 16px) 16px 0;
  }
  .shelf.fake .top {
    display: none;
  }
  /* 頂端列收起後，留一條底色墊在時鐘下面，書名捲過去才不會跟時鐘疊在一起 */
  .shelf.fake::before {
    content: '';
    position: sticky;
    top: 0;
    z-index: 5;
    display: block;
    height: var(--safe-t);
    background: var(--tape);
  }
  .stripes {
    position: absolute;
    left: 0;
    right: 0;
    top: calc(var(--safe-t));
    height: 6px;
    display: flex;
  }
  .stripes i {
    flex: 1;
  }
  .stripes i:nth-child(1) {
    background: var(--red);
  }
  .stripes i:nth-child(2) {
    background: var(--yellow);
  }
  .stripes i:nth-child(3) {
    background: var(--blue);
  }
  .bar {
    display: flex;
    color: var(--tape-ink);
    align-items: center;
    gap: 6px;
  }
  .bar button {
    width: 44px;
    height: 44px;
    display: grid;
    place-items: center;
    color: var(--tape-ink);
  }
  h1 {
    flex: 1;
    color: #fff;
    margin: 0;
    display: flex;
    align-items: baseline;
    gap: 10px;
  }
  .zh {
    white-space: nowrap;
    font-size: 24px;
    font-weight: 700;
    letter-spacing: 0.06em;
  }
  .en {
    font-size: 15px;
    font-weight: 700;
    letter-spacing: 0.3em;
    color: var(--tape-dim);
  }
  /* 手機放不下五顆鍵加英文名：收起英文名 */
  @media (max-width: 480px) {
    .en {
      display: none;
    }
  }
  .find {
    display: flex;
    gap: 8px;
    margin-top: 10px;
  }
  .find .search {
    flex: 1;
    min-width: 0;
  }
  .sort {
    flex: none;
    padding: 0 10px;
    border: 1.5px solid var(--tape-line);
    color: var(--tape-ink);
    font-size: 14px;
  }
  .search {
    display: flex;
    align-items: center;
    gap: 8px;
    border: 1.5px solid var(--tape-line);
    padding: 0 10px;
    color: var(--tape-dim);
  }
  .matches { margin: 20px 16px; overflow-wrap: anywhere; }
  .matches h2 { font-size: 18px; margin: 0 0 10px; padding: 0; }
  .matches button {
    display: block;
    width: 100%;
    text-align: left;
    border-top: 1px solid var(--tape-line);
    padding: 14px 0;
    line-height: 1.6;
    font-weight: 400;
    white-space: normal;
  }
  .matches span { display: block; color: var(--tape-dim); }
  .matches strong { font-weight: 800; }
  .search input {
    min-width: 0;
    flex: 1;
    background: none;
    border: 0;
    height: 44px;
    color: #fff;
    font-size: 16px;
    outline: none;
  }
  .search input::placeholder {
    color: var(--tape-dim);
  }
  .tabs {
    display: flex;
    gap: 2px;
    overflow-x: auto;
    margin: 10px -16px 0;
    padding: 0 16px;
    scrollbar-width: none;
  }
  .tabs button {
    flex: none;
    padding: 10px 12px;
    font-size: 15px;
    color: var(--tape-dim);
    border-bottom: 3px solid transparent;
  }
  .tabs .on {
    color: #fff;
    font-weight: 700;
    border-bottom-color: #fff;
  }
  .banner {
    margin: 12px 16px;
    padding: 10px 12px;
    border: 1.5px solid var(--tape-line);
    color: var(--tape-ink);
    font-size: 14px;
  }
  h2 {
    font-size: 15px;
    font-weight: 700;
    color: var(--tape-dim);
    margin: 22px 16px 10px;
    letter-spacing: 0.1em;
  }
  .cards {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(160px, 1fr));
    gap: 10px;
    padding: 0 16px;
  }
  .jcard {
    position: relative;
    display: flex;
    flex-direction: column;
    gap: 4px;
    background: var(--card);
    color: var(--ink);
    padding: 16px 12px 12px;
    text-decoration: none;
    min-height: 120px;
  }
  .jstripe {
    position: absolute;
    left: 0;
    right: 0;
    top: 0;
    height: 5px;
    display: flex;
  }
  .jstripe i {
    flex: 1;
  }
  .jno {
    font-size: 13px;
    font-weight: 700;
    color: var(--ink-3);
  }
  .jt {
    font-weight: 700;
    font-size: 15px;
    line-height: 1.4;
    display: -webkit-box;
    -webkit-line-clamp: 2;
    line-clamp: 2;
    -webkit-box-orient: vertical;
    overflow: hidden;
    flex: 1;
  }
  .jm {
    font-size: 12px;
    color: var(--ink-3);
  }
  .jbar {
    height: 4px;
    background: var(--rule);
  }
  .jbar i {
    display: block;
    height: 100%;
    background: var(--ink);
  }
  /* ---------- 封面：卡帶盒的窗口，圖片整張放進去，比例不合的地方露出外框色 ---------- */
  .cv {
    position: relative;
    display: block;
    flex: none;
    overflow: hidden;
    background: var(--tape);
  }
  .cv img {
    display: block;
    width: 100%;
    height: 100%;
    object-fit: contain;
  }
  .cvph {
    position: absolute;
    left: 0;
    right: 0;
    top: 0;
    height: 5px;
    display: flex;
  }
  .cvph i {
    flex: 1;
  }
  .cvname {
    position: absolute;
    inset: 5px 0 0;
    display: grid;
    place-items: center;
    padding: 10px;
    text-align: center;
    font-size: 13px;
    font-weight: 700;
    line-height: 1.4;
    color: var(--tape-dim);
    overflow-wrap: anywhere;
  }
  .cv.sm {
    width: 40px;
    height: 54px;
    align-self: center;
    margin-left: 10px;
    outline: 1px solid var(--tape-line);
  }
  .cv.xs {
    position: absolute;
    left: 10px;
    top: 16px;
    width: 32px;
    height: 44px;
  }
  .jcard {
    padding-left: 52px;
  }
  .cv.lg {
    width: 100%;
    aspect-ratio: 3 / 4;
    outline: 1px solid var(--tape-line);
  }
  .wall {
    list-style: none;
    margin: 18px 0 0;
    padding: 0 16px;
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(104px, 1fr));
    gap: 18px 12px;
  }
  @media (min-width: 700px) {
    .wall {
      grid-template-columns: repeat(auto-fill, minmax(136px, 1fr));
      gap: 22px 16px;
    }
  }
  .tile {
    display: flex;
    flex-direction: column;
    gap: 6px;
    color: #fff;
    text-decoration: none;
  }
  .tile .tapebar {
    margin-top: -4px;
  }
  .tile:hover .tt {
    text-decoration: underline;
    text-underline-offset: 0.2em;
  }
  .tt {
    font-size: 14px;
    font-weight: 700;
    line-height: 1.4;
    display: -webkit-box;
    -webkit-line-clamp: 2;
    line-clamp: 2;
    -webkit-box-orient: vertical;
    overflow: hidden;
  }
  .tm {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 4px 8px;
    font-size: 12px;
    color: var(--tape-dim);
  }
  .tm .no {
    font-size: 13px;
  }
  .tm .p {
    margin-left: auto;
    font-size: 14px;
  }
  .rack {
    list-style: none;
    margin: 18px 0 0;
    padding: 0 16px;
  }
  .rack li + li {
    margin-top: 6px;
  }
  .spine {
    display: flex;
    min-height: 64px;
    text-decoration: none;
    color: #fff;
    background: var(--tape-2);
  }
  .spine:hover .t {
    text-decoration: underline;
    text-underline-offset: 0.2em;
  }
  .st {
    width: 6px;
    flex: none;
    background: var(--tape-line);
  }
  .body {
    flex: 1;
    min-width: 0;
    padding: 10px 12px 9px;
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
  .l1 {
    display: flex;
    align-items: baseline;
    gap: 10px;
  }
  .no {
    flex: none;
    font-size: 14px;
    font-weight: 700;
    color: var(--tape-dim);
  }
  .t {
    flex: 1;
    min-width: 0;
    font-size: 16px;
    font-weight: 700;
    line-height: 1.4;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .p {
    flex: none;
    font-weight: 700;
    font-size: 15px;
    color: var(--tape-ink);
  }
  .l2 {
    display: flex;
    flex-wrap: wrap;
    gap: 4px 10px;
    font-size: 12.5px;
    color: var(--tape-dim);
  }
  .tag {
    border: 1px solid var(--tape-line);
    padding: 0 5px;
    color: var(--tape-ink);
  }
  .tag.a {
    border-color: var(--tape-ink);
  }
  .tag.s {
    border-color: var(--tape-ink);
    background: var(--tape-ink);
    color: var(--tape);
  }
  .src {
    margin-left: auto;
  }
  .pd {
    white-space: nowrap;
  }
  .tapebar {
    height: 2px;
    background: var(--tape-line);
    margin-top: 2px;
  }
  .tapebar i {
    display: block;
    height: 100%;
    background: var(--tape-ink);
  }
  .more {
    display: block;
    min-height: 44px;
    margin: 16px auto;
    padding: 10px 16px;
    border: 1.5px solid var(--tape-line);
    color: var(--tape-ink);
    font-size: 14px;
  }
  .mini {
    position: fixed;
    left: 8px;
    right: 8px;
    bottom: calc(8px + var(--safe-b));
    max-width: 864px;
    margin: 0 auto;
    display: flex;
    align-items: center;
    background: var(--card);
    color: var(--ink);
    border-top: 5px solid var(--tape-line);
    z-index: 10;
  }
  .mt {
    flex: 1;
    min-width: 0;
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 12px 14px;
    color: inherit;
    text-decoration: none;
    font-weight: 700;
  }
  .mtt {
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  /* 狀態記號跟閱讀器一樣：播放中＝兩個實心小捲盤、背景暫停＝半圓，其他＝空心圓 */
  .ms {
    width: 9px;
    height: 9px;
    flex: none;
    border-radius: 50%;
    border: 1.5px solid currentColor;
  }
  .ms[data-state='playing'] {
    width: 6px;
    height: 6px;
    background: currentColor;
    box-shadow: 9px 0 0 currentColor;
    margin-right: 9px;
  }
  .ms[data-state='paused'] {
    background: radial-gradient(currentColor 0 1.5px, transparent 2px);
  }
  .ms[data-state='loading'] {
    border-style: dashed;
  }
  .ms[data-state='error'] {
    border-radius: 0;
    transform: rotate(45deg) scale(0.85);
    background: currentColor;
  }
  .ms[data-state='holding'] {
    background: linear-gradient(90deg, currentColor 50%, transparent 50%);
  }
  .retry {
    margin-left: 6px;
    min-height: 44px;
    padding: 0 10px;
    border: 1.5px solid currentColor;
  }
  .mini button {
    width: 56px;
    height: 52px;
    display: grid;
    place-items: center;
    background: var(--red);
    color: #fff;
  }
  :global(:root[data-eink='true']) .en {
    color: #fff;
  }
  :global(:root[data-eink='true']) .spine {
    background: #fff;
    color: #000;
    border: 1.5px solid #000;
  }
  /* 電子紙把線條色都壓成黑：進度條的底和填色會一起變黑、書號變成白底白字，這裡改回看得出來 */
  :global(:root[data-eink='true']) .jbar,
  :global(:root[data-eink='true']) .tapebar {
    height: 6px;
    background: #fff;
    border: 1px solid #000;
  }
  :global(:root[data-eink='true']) .jbar i,
  :global(:root[data-eink='true']) .tapebar i {
    background: #000;
  }
  :global(:root[data-eink='true']) .no {
    color: #000;
  }
  :global(:root[data-eink='true']) .search {
    border-color: #fff;
  }
  :global(:root[data-eink='true']) .l2,
  :global(:root[data-eink='true']) .p,
  :global(:root[data-eink='true']) .tag {
    color: #000;
  }
</style>
