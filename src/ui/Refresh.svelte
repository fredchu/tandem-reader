<script lang="ts">
  import { refreshPage } from '../lib/update'
  import { toast } from '../lib/session.svelte'
  import Icon from './Icon.svelte'
  let { size = 20 }: { size?: number } = $props()
  let busy = $state(false)
  async function run() {
    busy = true
    if (await refreshPage()) return
    busy = false
    toast('連不上伺服器，稍後再試')
  }
</script>

<button onclick={run} disabled={busy} aria-label="重新整理" title="重新整理"><Icon name="refresh" {size} /></button>

<style>
  button {
    width: 44px;
    height: 44px;
    display: grid;
    place-items: center;
    color: inherit;
  }
</style>
