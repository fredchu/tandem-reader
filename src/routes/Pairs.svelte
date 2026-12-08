<script lang="ts">
  import { onMount } from 'svelte'
  import { getJson, send } from '../lib/api'
  import { fmtDur } from '../lib/catno'
  import { go, toast } from '../lib/session.svelte'
  import Icon from '../ui/Icon.svelte'

  type Brief = { id: string; title: string; author: string; kind: string; lang: string; source: string }
  type Row = {
    audio: { id: string; title: string; author: string; kind: string; duration: number }
    text: Brief | null
    how: string
    pending: Brief[]
    rate: number | null
  }
  let rows: Row[] = $state([])
  let filter = $state<'book' | 'all' | 'todo'>('book')
  let picking = $state<string | null>(null)
  let q = $state('')
  let found: Brief[] = $state([])
  let busy = $state(false)

  const HOW: Record<string, string> = {
    manual: '你指定的',
    sidecar: '說明檔指定',
    title: '書名相同',
    name: '檔名相同',
    content: '內容比對',
    pending: '有幾本都像，請你選',
    unpaired: '你設成不配對',
    none: '沒找到原文',
  }

  let canEdit = $state(true)
  async function load() {
    rows = await getJson<Row[]>('/api/pairs')
    canEdit = (await getJson<{ canEditPairs: boolean }>('/api/me').catch(() => null))?.canEditPairs ?? true
  }
  onMount(load)

  const shown = $derived(
    rows.filter((r) => (filter === 'all' ? true : filter === 'todo' ? !r.text || (r.rate ?? 1) < 0.5 : r.audio.kind === 'book')),
  )

  let timer = 0
  function search(v: string) {
    q = v
    clearTimeout(timer)
    timer = window.setTimeout(async () => {
      found = v.trim() ? await getJson<Brief[]>(`/api/search?q=${encodeURIComponent(v)}`) : []
    }, 250)
  }
  function startPick(r: Row) {
    picking = r.audio.id
    q = ''
    found = r.pending
  }
  async function choose(audio: string, text: string | null) {
    busy = true
    try {
      const res = await send('POST', '/api/pairs', { audio, text })
      if (!res.ok) throw new Error(String(res.status))
      picking = null
      await load()
      const row = rows.find((r) => r.audio.id === audio)
      toast(text ? `配好了，對上 ${Math.round((row?.rate ?? 0) * 100)}%` : '已設成不配對')
    } catch (e) {
      toast('沒存到：' + (e as Error).message)
    } finally {
      busy = false
    }
  }
  async function reset(audio: string) {
    await send('DELETE', `/api/pairs/${audio}`)
    await load()
    toast('改回自動配對')
  }
</script>

<div class="page">
  <header>
    <button class="back" onclick={() => go('/')} aria-label="回書櫃"><Icon name="left" /></button>
    <h1>配對</h1>
  </header>
  <p class="lead">每個有聲書要對到一本原文，聽的時候才能在原排版上跟著畫底色。自動配不到或配錯的，在這裡指定。</p>
  {#if !canEdit}<p class="lead">配對大家共用，只有管理的人能改；你可以看，但不能改。</p>{/if}
  <nav class="seg">
    <button class:on={filter === 'book'} onclick={() => (filter = 'book')}>有聲書</button>
    <button class:on={filter === 'todo'} onclick={() => (filter = 'todo')}>要處理的</button>
    <button class:on={filter === 'all'} onclick={() => (filter = 'all')}>全部（含文章）</button>
  </nav>
  <ul>
    {#each shown as r (r.audio.id)}
      <li class:warn={!r.text || (r.rate ?? 1) < 0.5}>
        <div class="a">
          <span class="t">{r.audio.title}</span>
          <span class="m cond">{fmtDur(r.audio.duration)}</span>
        </div>
        <div class="x">
          {#if r.text}
            <span class="arrow" aria-hidden="true"></span>
            <span class="tt">{r.text.title}</span>
          {:else}
            <span class="none">還沒有原文，用逐字稿顯示</span>
          {/if}
        </div>
        <div class="meta">
          <span>{HOW[r.how] ?? r.how}</span>
          {#if r.rate != null}<span class="cond rate" class:low={r.rate < 0.5}>對上 {Math.round(r.rate * 100)}%</span>{/if}
          <span class="sp"></span>
          {#if canEdit}
            {#if r.how === 'manual' || r.how === 'unpaired'}<button onclick={() => reset(r.audio.id)}>改回自動</button>{/if}
            <button onclick={() => startPick(r)}>{r.text ? '換一本' : '指定原文'}</button>
          {/if}
        </div>
        {#if picking === r.audio.id}
          <div class="pick">
            <!-- svelte-ignore a11y_autofocus -->
            <input type="search" placeholder="找原文的書名或作者" value={q} oninput={(e) => search(e.currentTarget.value)} autofocus />
            {#each found as f (f.id)}
              <button class="opt" disabled={busy} onclick={() => choose(r.audio.id, f.id)}>
                <span>{f.title}</span><small>{f.author} · {f.source}{f.lang === 'bi' ? ' · 中英對照' : ''}</small>
              </button>
            {/each}
            <div class="prow">
              <button disabled={busy} onclick={() => choose(r.audio.id, null)}>不要配對</button>
              <button onclick={() => (picking = null)}>取消</button>
            </div>
          </div>
        {/if}
      </li>
    {/each}
  </ul>
</div>

<style>
  .page {
    max-width: 760px;
    margin: 0 auto;
    min-height: 100dvh;
    background: var(--card);
    color: var(--ink);
    padding: calc(var(--safe-t) + 10px) calc(16px + var(--safe-r)) calc(40px + var(--safe-b)) calc(16px + var(--safe-l));
  }
  header {
    display: flex;
    align-items: center;
    gap: 6px;
    border-bottom: 6px solid;
    border-image: linear-gradient(90deg, var(--red) 0 33.3%, var(--yellow) 0 66.6%, var(--blue) 0) 1;
    padding-bottom: 8px;
  }
  .back {
    width: 44px;
    height: 44px;
    display: grid;
    place-items: center;
    margin-left: -8px;
  }
  h1 {
    margin: 0;
    font-size: 22px;
  }
  .lead {
    color: var(--ink-2);
    font-size: 15px;
    line-height: 1.7;
  }
  .seg {
    display: flex;
    border: 1.5px solid var(--ink);
    width: fit-content;
  }
  .seg button {
    min-height: 44px;
    padding: 7px 12px;
    font-size: 14px;
  }
  .seg .on {
    background: var(--ink);
    color: var(--card);
  }
  ul {
    list-style: none;
    padding: 0;
    margin: 16px 0 0;
  }
  li {
    border-top: 1.5px solid var(--rule);
    padding: 12px 0;
  }
  .a {
    display: flex;
    gap: 10px;
    align-items: baseline;
  }
  .t {
    flex: 1;
    font-weight: 700;
    font-size: 16px;
  }
  .m {
    color: var(--ink-3);
    font-size: 14px;
  }
  .x {
    display: flex;
    gap: 8px;
    align-items: center;
    margin-top: 4px;
    font-size: 15px;
  }
  .arrow {
    width: 16px;
    height: 2px;
    background: var(--ink-3);
    flex: none;
  }
  .none {
    color: var(--ink-3);
  }
  .warn .none::before {
    content: '';
    display: inline-block;
    width: 8px;
    height: 8px;
    margin-right: 6px;
    background: currentColor;
    transform: rotate(45deg);
  }
  .meta {
    display: flex;
    flex-wrap: wrap;
    gap: 6px 12px;
    align-items: center;
    margin-top: 6px;
    font-size: 13px;
    color: var(--ink-3);
  }
  .rate {
    font-size: 14px;
    font-weight: 700;
    color: var(--ink);
  }
  .rate.low {
    color: var(--ink-2);
    text-decoration: underline wavy;
    text-underline-offset: 3px;
  }
  .sp {
    flex: 1;
  }
  .meta button,
  .prow button {
    border: 1.5px solid var(--ink);
    min-height: 44px;
    padding: 5px 12px;
    font-size: 13px;
    color: var(--ink);
  }
  .pick {
    margin-top: 10px;
    border: 1.5px solid var(--ink);
    padding: 10px;
  }
  .pick input {
    width: 100%;
    border: 1.5px solid var(--ink);
    padding: 8px 10px;
    font-size: 16px;
  }
  .opt {
    display: block;
    width: 100%;
    text-align: left;
    padding: 9px 4px;
    border-bottom: 1px solid var(--rule);
  }
  .opt small {
    display: block;
    color: var(--ink-3);
  }
  .prow {
    display: flex;
    gap: 8px;
    margin-top: 10px;
  }
</style>
