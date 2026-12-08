<script lang="ts">
  // 一套自己畫的圖示：同一種線寬、方頭，跟卡帶外框的平塗硬邊一致
  let { name, size = 20 }: { name: string; size?: number } = $props()
</script>

<svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="square" stroke-linejoin="miter" aria-hidden="true">
  {#if name === 'play'}
    <path d="M7 4.5v15l12-7.5z" fill="currentColor" stroke="none" />
  {:else if name === 'pause'}
    <path d="M7 5h3.5v14H7zM13.5 5H17v14h-3.5z" fill="currentColor" stroke="none" />
  {:else if name === 'back'}
    <path d="M11 6l-7 6 7 6M20 6l-7 6 7 6" />
  {:else if name === 'fwd'}
    <path d="M13 6l7 6-7 6M4 6l7 6-7 6" />
  {:else if name === 'list'}
    <path d="M4 6h16M4 12h16M4 18h10" />
  {:else if name === 'close'}
    <path d="M5 5l14 14M19 5L5 19" />
  {:else if name === 'undo'}
    <path d="M9 5l-5 5 5 5M4 10h10a5 5 0 010 10h-4" />
  {:else if name === 'left'}
    <path d="M15 5l-7 7 7 7" />
  {:else if name === 'right'}
    <path d="M9 5l7 7-7 7" />
  {:else if name === 'up'}
    <path d="M5 15l7-7 7 7" />
  {:else if name === 'down'}
    <path d="M5 9l7 7 7-7" />
  {:else if name === 'save'}
    <path d="M12 3v12M6.5 9.5L12 15l5.5-5.5M4 20h16" />
  {:else if name === 'saved'}
    <path d="M4 20h16M6 11l4 4 8-9" />
  {:else if name === 'trash'}
    <path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13" />
  {:else if name === 'line'}
    <path d="M4 20h16" /><path d="M7 15l8.5-8.5 3 3L10 18H7z" />
  {:else if name === 'note'}
    <path d="M5 4h14v12l-4 4H5z" /><path d="M15 20v-4h4M9 9h6M9 13h4" />
  {:else if name === 'gear'}
    <path d="M4 7h10M18 7h2M4 17h2M10 17h10" /><path d="M14 4.5h4v5h-4zM6 14.5h4v5H6z" />
  {:else if name === 'grid'}
    <path d="M4 4h6.5v6.5H4zM13.5 4H20v6.5h-6.5zM4 13.5h6.5V20H4zM13.5 13.5H20V20h-6.5z" />
  {:else if name === 'search'}
    <path d="M10.5 4a6.5 6.5 0 110 13 6.5 6.5 0 010-13zM15.5 15.5L20 20" />
  {:else if name === 'zoom-in'}
    <path d="M10.5 4a6.5 6.5 0 110 13 6.5 6.5 0 010-13zM15.5 15.5L20 20M7.5 10.5h6M10.5 7.5v6" />
  {:else if name === 'zoom-out'}
    <path d="M10.5 4a6.5 6.5 0 110 13 6.5 6.5 0 010-13zM15.5 15.5L20 20M7.5 10.5h6" />
  {:else if name === 'pair'}
    <path d="M3 8h8v8H3zM13 8h8v8h-8zM11 12h2" />
  {:else if name === 'phone'}
    <path d="M7 3h10v18H7zM11 18h2" />
  {:else if name === 'target'}
    <path d="M12 3v4M12 17v4M3 12h4M17 12h4" /><path d="M9 9h6v6H9z" />
  {:else if name === 'mic'}
    <path d="M4 12h2M8 8v8M12 5v14M16 9v6M20 11v2" />
  {:else if name === 'page'}
    <path d="M6 3h12v18H6zM9 8h6M9 12h6M9 16h4" />
  {:else if name === 'side'}
    <path d="M3 5h18v14H3zM15 5v14" />
  {:else if name === 'tape'}
    <path d="M3 6h18v12H3z" /><circle cx="8.5" cy="11.5" r="2" /><circle cx="15.5" cy="11.5" r="2" /><path d="M8 18l1.5-3h5l1.5 3" />
  {:else if name === 'max'}
    <path d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5" />
  {:else if name === 'min'}
    <path d="M9 4v5H4M20 9h-5V4M15 20v-5h5M4 15h5v5" />
  {:else if name === 'refresh'}
    <path d="M20 5v5h-5M4 19v-5h5" /><path d="M19 10a7.5 7.5 0 00-13.5-2M5 14a7.5 7.5 0 0013.5 2" />
  {/if}
</svg>
