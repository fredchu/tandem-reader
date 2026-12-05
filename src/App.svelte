<script lang="ts">
  import { route, now } from './lib/session.svelte'
  import Shelf from './routes/Shelf.svelte'
  import Reader from './routes/Reader.svelte'
  import Pairs from './routes/Pairs.svelte'
  import Settings from './routes/Settings.svelte'
  import Login from './routes/Login.svelte'
  import { LoginNeeded } from './lib/api'

  let needLogin = $state(false)
  addEventListener('unhandledrejection', (e) => {
    if (e.reason instanceof LoginNeeded) needLogin = true
  })
  const readerId = $derived(route.path.startsWith('/r/') ? route.path.slice(3) : '')
</script>

{#if needLogin}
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

{#if now.toast}
  <div class="toast" role="status">{now.toast}</div>
{/if}

<style>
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
