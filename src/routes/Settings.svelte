<script lang="ts">
  import { currentScriptPath } from '../../shared/build-id'
  import { native } from '../reader/native'
  import { onMount } from 'svelte'
  import { getJson, send, sharingEnabled, listShares, deleteShare, shareText, type ShareView } from '../lib/api'
  import { prefs, savePrefs } from '../lib/prefs.svelte'
  import { savedList, removeItem, storageInfo, type Saved } from '../lib/offline'
  import { go, toast } from '../lib/session.svelte'
  import { checkUpdate, applyUpdate } from '../lib/update'
  import Icon from '../ui/Icon.svelte'
  import ViewPanel from '../ui/ViewPanel.svelte'

  let saved: Saved[] = $state(Object.values(savedList()))
  let info = $state({ usage: 0, quota: 0, persisted: false })
  type Status = { scan: { running: boolean; lastFinished: number; error: string | null; step: string; done: number; total: number }; count: number }
  let status = $state<Status | null>(null)

  const version = __APP_VERSION__
  const script = currentScriptPath()
  const fingerprint = script?.match(/\/assets\/index-([^/]+)\.js$/)?.[1] ?? '開發版'
  let checking = $state(false)

  async function checkVersion() {
    if (checking) return
    checking = true
    try {
      const result = await checkUpdate()
      if (result === 'new') {
        toast('找到新版，更新中…')
        if (!(await applyUpdate())) toast('連不上伺服器，稍後再試')
      } else if (result === 'same') {
        toast('已經是最新版')
      } else {
        toast('連不上伺服器，稍後再試')
      }
    } finally {
      checking = false
    }
  }

  let shares = $state<ShareView[]>([])
  let closing = $state<string | null>(null)
  onMount(async () => {
    if (await sharingEnabled().catch(() => false)) {
      shares = await listShares().catch(() => {
        toast('無法載入分享清單')
        return []
      })
    }
  })
  async function closeShare(code: string) {
    closing = code
    try {
      if (!(await deleteShare(code))) throw new Error()
      shares = shares.filter((s) => s.code !== code)
    } catch {
      toast('無法關掉分享，請重新確認分享狀態')
    } finally {
      closing = null
    }
  }
  async function copyShare(share: ShareView) {
    try {
      await navigator.clipboard.writeText(share.title ? `${shareText(share.title, share.author)}\n${share.url}` : share.url)
      toast('已複製')
    } catch {
      toast('無法複製網址')
    }
  }

  const mb = (b: number) => (b / 1048576).toFixed(b > 1e9 ? 0 : 1) + ' MB'
  onMount(async () => {
    info = await storageInfo()
    status = await getJson<Status>('/api/status').catch(() => null)
  })
  async function rescan() {
    await send('POST', '/api/rescan')
    toast('開始重新整理書櫃')
    status = await getJson<Status>('/api/status').catch(() => null)
  }
  onMount(() => {
    if (!native) return
    addEventListener('tandem:offline', refreshSaved)
    return () => removeEventListener('tandem:offline', refreshSaved)
  })
  async function drop(id: string) {
    await removeItem(id)
    await refreshSaved()
  }
  async function refreshSaved() {
    saved = Object.values(savedList())
    info = await storageInfo()
  }
</script>

<div class="page">
  <header>
    <button class="back" onclick={() => go('/')} aria-label="回書櫃"><Icon name="left" /></button>
    <h1>設定</h1>
  </header>

  <section>
    <h2>這台裝置</h2>
    <label class="opt">
      <span>簡體書自動轉成繁體<small>總開關；每本書也能在閱讀時單獨切換</small></span>
      <input type="checkbox" checked={prefs.s2t} onchange={(e) => ((prefs.s2t = e.currentTarget.checked), savePrefs())} />
    </label>
    {#if !native}
    <label class="opt">
      <span>背景暫停時保持喚醒<small>iPhone 主畫面 app 在背景暫停後常叫不醒；開著會播無聲音檔最多 30 分鐘</small></span>
      <input type="checkbox" checked={prefs.keepAlive} onchange={(e) => ((prefs.keepAlive = e.currentTarget.checked), savePrefs())} />
    </label>
    {/if}
  </section>

  <section class="vpwrap">
    <h2>主題與版面（這台裝置）</h2>
    <ViewPanel />
  </section>

  <section>
    <h2>存在手機裡 <span class="cond">{mb(info.usage)}</span></h2>
    {#if !info.persisted}
      <p class="hint">瀏覽器還沒答應「不自動清掉」。加到主畫面後再存一本，通常就會答應。</p>
    {/if}
    {#if !saved.length}
      <p class="hint">還沒有。打開一本書，在「顯示」裡按「存下來」。</p>
    {/if}
    {#each saved as s (s.id)}
      <div class="opt">
        <a href={`#/r/${s.id}`}>{s.title}<small>{mb(s.bytes)}{s.audio ? ' · 含有聲書' : ''}</small></a>
        <button class="btn" onclick={() => drop(s.id)}><Icon name="trash" size={16} /> 移除</button>
      </div>
    {/each}
  </section>

  {#if shares.length}
    <section>
      <h2>分享中的文章</h2>
      {#each shares as share (share.code)}
        <div class="opt share">
          <span>{share.title ?? '文章已不在書庫'}
            <small>{share.marks ? (share.notes ? '帶劃線、帶備註' : '帶劃線') : '只有文章'}</small>
          </span>
          <button class="btn" onclick={() => copyShare(share)}>複製網址</button>
          <button class="btn" disabled={closing !== null} onclick={() => closeShare(share.code)}>關掉</button>
        </div>
      {/each}
    </section>
  {/if}

  <section>
    <h2>書櫃</h2>
    <div class="opt">
      <span>
        {status ? `${status.count} 項` : '讀不到伺服器'}
        <small>
          {#if status?.scan.running}整理中 {status.scan.step} {status.scan.done}／{status.scan.total}
          {:else if status?.scan.error}上次失敗：{status.scan.error}
          {:else if status?.scan.lastFinished}上次整理 {new Date(status.scan.lastFinished).toLocaleString('zh-TW')}{/if}
        </small>
      </span>
      <button class="btn" onclick={rescan}><Icon name="refresh" size={16} /> 重新整理</button>
    </div>
    <div class="opt">
      <span>配對有聲書<small>有聲書對不到原文、或對錯了</small></span>
      <button class="btn" onclick={() => go('/pairs')}><Icon name="pair" size={16} /> 打開</button>
    </div>
  </section>

  <section>
    <h2>版本</h2>
    <div class="opt">
      <span>並讀 {version}<small>{fingerprint}</small></span>
      <button class="btn" onclick={checkVersion} disabled={checking}>檢查更新</button>
    </div>
    <div class="opt">
      <span class="hint">檢查未能換版時</span>
      <button class="btn" onclick={async () => { if (!(await applyUpdate())) toast('連不上伺服器，稍後再試') }}>強制重新載入</button>
    </div>
  </section>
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
    margin-left: -12px;
  }
  h1 {
    margin: 0;
    font-size: 22px;
  }
  h2 {
    font-size: 15px;
    color: var(--ink-2);
    margin: 26px 0 4px;
    letter-spacing: 0.08em;
  }
  .opt {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    padding: 14px 0;
    border-bottom: 1px solid var(--rule);
    font-size: 15px;
  }
  .share {
    flex-wrap: wrap;
  }
  .share span {
    flex: 1 1 14em;
    overflow-wrap: anywhere;
  }
  .opt a {
    color: var(--ink);
    text-decoration: none;
    font-weight: 700;
  }
  .opt small {
    display: block;
    font-size: 12.5px;
    color: var(--ink-3);
    font-weight: 400;
    margin-top: 2px;
  }
  .btn {
    flex: none;
    display: inline-flex;
    gap: 6px;
    align-items: center;
    border: 1.5px solid var(--ink);
    padding: 7px 12px;
    font-size: 14px;
  }
  .vpwrap :global(.opt),
  .vpwrap :global(h3),
  .vpwrap :global(.swatches) {
    padding-left: 0;
    padding-right: 0;
    margin-left: 0;
    margin-right: 0;
  }
  .hint {
    color: var(--ink-2);
    font-size: 14px;
  }
</style>
