<script lang="ts">
  let { onDone }: { onDone: () => void } = $props()
  let pw = $state('')
  let bad = $state(false)
  async function submit(e: SubmitEvent) {
    e.preventDefault()
    const r = await fetch('/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: pw }) })
    if (r.ok) {
      onDone()
      location.reload()
    } else bad = true
  }
</script>

<form class="login" onsubmit={submit}>
  <h1>並讀</h1>
  <label>
    <span>密碼</span>
    <!-- svelte-ignore a11y_autofocus -->
    <input type="password" bind:value={pw} autocomplete="current-password" autofocus />
  </label>
  {#if bad}<p>密碼不對，再試一次。</p>{/if}
  <button type="submit">進入書櫃</button>
</form>

<style>
  .login {
    max-width: 320px;
    margin: 18dvh auto 0;
    padding: 24px;
    background: var(--card);
    border-top: 6px solid var(--yellow);
  }
  h1 {
    margin: 0 0 16px;
    font-size: 24px;
  }
  label span {
    display: block;
    font-size: 14px;
    margin-bottom: 4px;
  }
  input {
    width: 100%;
    border: 1.5px solid var(--ink);
    padding: 9px;
    font-size: 16px;
  }
  p {
    color: var(--red);
    font-size: 14px;
  }
  button {
    margin-top: 14px;
    width: 100%;
    background: var(--red-key);
    color: #fff;
    padding: 11px;
    font-weight: 700;
  }
</style>
