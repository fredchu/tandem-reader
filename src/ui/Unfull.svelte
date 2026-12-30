<script lang="ts">
  import { screen, toggleFull } from '../lib/fullscreen.svelte'
  import Icon from './Icon.svelte'
</script>

{#if screen.fake}
  <button class="unfull" onclick={toggleFull} aria-label="離開全螢幕" title="離開全螢幕"><Icon name="min" size={18} /></button>
{/if}

<style>
  .unfull {
    position: fixed;
    z-index: 30;
    top: calc(var(--safe-t) + 8px);
    right: calc(var(--safe-r) + 8px);
    width: 36px;
    height: 36px;
    display: grid;
    place-items: center;
    border: 0;
    border-radius: 0;
    background: var(--tape);
    color: #fff;
    opacity: 0.55;
  }
</style>
