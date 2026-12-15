<script module lang="ts">
  let lastUpdateCheck = -Infinity
  let updateDismissed = false
</script>

<script lang="ts">
  import { onMount } from 'svelte'
  import { checkUpdate, applyUpdate } from './lib/update'
  import { route, now, toast } from './lib/session.svelte'
  import Shelf from './routes/Shelf.svelte'
  import Reader from './routes/Reader.svelte'
  import Pairs from './routes/Pairs.svelte'
  import Settings from './routes/Settings.svelte'
  import Login from './routes/Login.svelte'
  import { LoginNeeded } from './lib/api'
  import { guestCode } from './lib/guest'

  let showUpdate = $state(false)
  function dismissUpdate() {
    updateDismissed = true
    showUpdate = false
  }
  onMount(() => {
    // 訪客：不檢查新版（index.html 在登入鎖後面，抓到的是登入頁，會誤報有新版）
    if (guestCode) return
    async function checkForeground() {
      if (document.visibilityState !== 'visible' || updateDismissed) return
      const time = Date.now()
      if (time - lastUpdateCheck < 10 * 60_000) return
      lastUpdateCheck = time
      if (await checkUpdate() === 'new' && !updateDismissed) showUpdate = true
    }
    void checkForeground()
    document.addEventListener('visibilitychange', checkForeground)
    return () => document.removeEventListener('visibilitychange', checkForeground)
  })

  let needLogin = $state(false)
  addEventListener('unhandledrejection', (e) => {
    if (!guestCode && e.reason instanceof LoginNeeded) needLogin = true
  })
  const readerId = $derived(route.path.startsWith('/r/') ? route.path.slice(3) : '')
</script>

<!-- 訪客只看得到分享的這一篇：改 hash 也不離開 -->
{#if guestCode}
  <Reader id={guestCode} />
{:else if needLogin}
  <Login onDone={() => (needLogin = false)} />
{:else if readerId}
  {#key readerId}
    <Reader id={readerId} />
  {/key}
{:else if route.path === '/pairs'}
  <Pairs />
{:else if route.path === '/settings'}
  <Settings />
{:else}
  <Shelf />
{/if}

{#if showUpdate}
  <div class="update-banner" role="status">
    <button class="update-action" onclick={async () => { if (!(await applyUpdate())) toast('連不上伺服器，稍後再試') }}>有新版，按這裡更新</button>
    <button class="update-close" onclick={dismissUpdate} aria-label="關閉更新提示">×</button>
  </div>
{/if}

{#if now.toast}
  <div class="toast" role="status">{now.toast}</div>
{/if}

<style>
  .update-banner {
    position: fixed;
    top: var(--safe-t);
    left: calc(8px + var(--safe-l));
    right: calc(8px + var(--safe-r));
    display: flex;
    background: var(--tape);
    color: var(--tape-ink);
    border: 1.5px solid var(--yellow);
    z-index: 60;
  }
  .update-banner button {
    min-height: 44px;
    color: inherit;
    padding: 8px 14px;
  }
  .update-action {
    flex: 1;
    text-align: left;
  }
  .update-close {
    min-width: 44px;
  }
  .toast {
    position: fixed;
    left: 50%;
    bottom: calc(196px + var(--safe-b));
    transform: translateX(-50%);
    max-width: min(92vw, 420px);
    background: var(--tape);
    color: #fff;
    border: 1.5px solid var(--yellow);
    padding: 8px 14px;
    font-size: 14px;
    z-index: 50;
  }
</style>
