<script lang="ts">
  // 磁帶窗：左邊是還沒聽的、右邊是聽過的，捲盤大小跟著進度變
  let { frac = 0, spinning = false }: { frac?: number; spinning?: boolean } = $props()
  const MIN = 26
  const MAX = 48
  const f = $derived(Math.min(1, Math.max(0, frac)))
  const left = $derived(MIN + (MAX - MIN) * Math.sqrt(1 - f))
  const right = $derived(MIN + (MAX - MIN) * Math.sqrt(f))
</script>

{#snippet reel(size: number, slow: boolean)}
  <span class="reel" style:width={`${size}px`} style:height={`${size}px`}>
    <!-- 輪轂：白圈加三個齒，轉動時看得出來 -->
    <svg class="hub" class:slow viewBox="0 0 20 20" aria-hidden="true">
      <circle cx="10" cy="10" r="8" fill="none" stroke="#fff" stroke-width="2.4" />
      <path d="M10 2.5v4M3.5 13.8l3.5-2M16.5 13.8l-3.5-2" stroke="#fff" stroke-width="2.4" />
    </svg>
  </span>
{/snippet}

<div class="reels" class:spin={spinning} aria-hidden="true">
  {@render reel(left, false)}
  <span class="tape"></span>
  {@render reel(right, true)}
</div>

<style>
  .reels {
    position: absolute;
    inset: 0;
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 0 18px;
  }
  .reel {
    position: relative;
    border-radius: 50%;
    background: #5a3b2c;
    border: 3px solid #fff;
    display: grid;
    place-items: center;
    transition:
      width 0.6s ease-out,
      height 0.6s ease-out;
    z-index: 1;
  }
  .hub {
    width: 18px;
    height: 18px;
  }
  .spin .hub {
    animation: turn 2.4s linear infinite;
  }
  .spin .hub.slow {
    animation-duration: 3.6s;
  }
  .tape {
    position: absolute;
    left: 40px;
    right: 40px;
    top: 50%;
    height: 2px;
    background: var(--tape-line);
  }
  @keyframes turn {
    to {
      transform: rotate(-360deg);
    }
  }
  :global(:root[data-eink='true']) .reel {
    background: #000;
  }
</style>
