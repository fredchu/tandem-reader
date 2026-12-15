<script lang="ts">
  // 主題與版面：閱讀器的「顯示」分頁和設定頁共用
  import { prefs, savePrefs, THEMES, type Theme } from '../lib/prefs.svelte'
  import { guestCode } from '../lib/guest'

  let {
    canColumns = true,
    zh = true,
    onlayout = () => {},
  }: { canColumns?: boolean; zh?: boolean; onlayout?: () => void } = $props()

  function set<K extends keyof typeof prefs>(k: K, v: (typeof prefs)[K], relayout = true) {
    prefs[k] = v
    savePrefs()
    if (relayout) requestAnimationFrame(() => onlayout())
  }
  const lights = THEMES.filter((t) => !t.dark)
  const darks = THEMES.filter((t) => t.dark)
  // 從「照書本」開始調時，以常見的 0.75em 為起點
  const gap = () => (prefs.spacing === 'book' ? 0.75 : prefs.spacing)
</script>

<div class="vp">
  <h3>主題</h3>
  {#if prefs.eink}
    <p class="note">電子紙模式一律黑白，主題要關掉電子紙模式才看得到。</p>
  {:else}
  <div class="swatches" role="radiogroup" aria-label="主題">
    <button class="sw sys" class:on={prefs.theme === 'system'} role="radio" aria-checked={prefs.theme === 'system'} onclick={() => set('theme', 'system', false)}>
      <span class="chip" aria-hidden="true">
        <i style:background={THEMES.find((t) => t.id === prefs.lightTheme)!.card}></i>
        <i style:background={THEMES.find((t) => t.id === prefs.darkTheme)!.card}></i>
      </span>
      跟隨系統
    </button>
    {#each THEMES as t (t.id)}
      <button class="sw" class:on={prefs.theme === t.id} role="radio" aria-checked={prefs.theme === t.id} onclick={() => set('theme', t.id, false)}>
        <span class="chip" style:background={t.frame} aria-hidden="true">
          <b style:background={t.card} style:color={t.ink}>字</b>
        </span>
        {t.name}
      </button>
    {/each}
  </div>
  {#if prefs.theme === 'system'}
    <div class="opt">
      <span>系統是淺色時</span>
      <div class="seg">
        {#each lights as t}<button class:on={prefs.lightTheme === t.id} onclick={() => set('lightTheme', t.id as Theme, false)}>{t.name}</button>{/each}
      </div>
    </div>
    <div class="opt">
      <span>系統是深色時</span>
      <div class="seg">
        {#each darks as t}<button class:on={prefs.darkTheme === t.id} onclick={() => set('darkTheme', t.id as Theme, false)}>{t.name}</button>{/each}
      </div>
    </div>
  {/if}
  {/if}
  <label class="opt">
    <span>電子紙模式<small>Boox 這類閱讀器用：不動畫、純黑白、多一排翻頁鍵</small></span>
    <input type="checkbox" checked={prefs.eink} onchange={(e) => set('eink', e.currentTarget.checked)} />
  </label>

  <h3>版面</h3>
  <div class="opt">
    <span>排列<small>{canColumns ? '單欄、雙欄是一頁一頁翻' : '螢幕夠寬才能雙欄；直排書照直排'}</small></span>
    <div class="seg">
      <button class:on={prefs.layout === 'scroll'} onclick={() => set('layout', 'scroll')}>捲動</button>
      <button class:on={prefs.layout === 'pages'} onclick={() => set('layout', 'pages')}>單欄</button>
      <button class:on={prefs.layout === 'columns'} disabled={!canColumns} onclick={() => set('layout', 'columns')}>雙欄</button>
    </div>
  </div>
  <div class="opt">
    <span>底部按鈕<small>{guestCode ? '' : '播放、'}上一頁下一頁、目錄；收起時只留一條進度，頁首的卡帶鍵也能開關</small></span>
    <div class="seg">
      <button class:on={prefs.controls} onclick={() => set('controls', true, false)}>顯示</button>
      <button class:on={!prefs.controls} onclick={() => set('controls', false, false)}>收起</button>
    </div>
  </div>
  {#if !prefs.eink}
    <div class="opt">
      <span>翻頁<small>單欄、雙欄翻頁時要不要滑過去</small></span>
      <div class="seg">
        <button class:on={prefs.pageAnim} onclick={() => set('pageAnim', true, false)}>滑動</button>
        <button class:on={!prefs.pageAnim} onclick={() => set('pageAnim', false, false)}>直接換</button>
      </div>
    </div>
  {/if}
  {#if zh}
    <div class="opt">
      <span>直排<small>中文直排書由右往左翻</small></span>
      <div class="seg">
        <button class:on={prefs.vertical === 'book'} onclick={() => set('vertical', 'book')}>照書本</button>
        <button class:on={prefs.vertical === 'on'} onclick={() => set('vertical', 'on')}>直排</button>
        <button class:on={prefs.vertical === 'off'} onclick={() => set('vertical', 'off')}>橫排</button>
      </div>
    </div>
  {/if}

  <h3>文字</h3>
  <div class="opt">
    <span>字級</span>
    <div class="seg">
      <button onclick={() => set('fontSize', Math.max(13, prefs.fontSize - 1))} aria-label="字變小">小</button>
      <b class="cond">{prefs.fontSize}</b>
      <button onclick={() => set('fontSize', Math.min(28, prefs.fontSize + 1))} aria-label="字變大">大</button>
    </div>
  </div>
  <div class="opt">
    <span>行高</span>
    <div class="seg">
      <button onclick={() => set('lineHeight', Math.max(1.3, +(prefs.lineHeight - 0.1).toFixed(2)))} aria-label="行距變小">密</button>
      <b class="cond">{prefs.lineHeight.toFixed(2)}</b>
      <button onclick={() => set('lineHeight', Math.min(2.4, +(prefs.lineHeight + 0.1).toFixed(2)))} aria-label="行距變大">鬆</button>
    </div>
  </div>
  <div class="opt">
    <span>字體</span>
    <div class="seg">
      <button class:on={prefs.font === 'sans'} onclick={() => set('font', 'sans')}>黑體</button>
      <button class:on={prefs.font === 'serif'} onclick={() => set('font', 'serif')} style:font-family="var(--serif)">明體</button>
      <button class:on={prefs.font === 'kai'} onclick={() => set('font', 'kai')} style:font-family="var(--kai)">楷體</button>
      <button class:on={prefs.font === 'book'} onclick={() => set('font', 'book')}>照書本</button>
    </div>
  </div>

  <h3>頁面</h3>
  <div class="opt">
    <span>左右留白</span>
    <div class="seg">
      <button onclick={() => set('pad', Math.max(0, prefs.pad - 4))} aria-label="留白變窄">窄</button>
      <b class="cond">{prefs.pad}</b>
      <button onclick={() => set('pad', Math.min(96, prefs.pad + 4))} aria-label="留白變寬">寬</button>
    </div>
  </div>
  <div class="opt">
    <span>一行最長<small>大螢幕才看得出差別</small></span>
    <div class="seg">
      <button class:on={prefs.measure === 'narrow'} onclick={() => set('measure', 'narrow')}>短</button>
      <button class:on={prefs.measure === 'normal'} onclick={() => set('measure', 'normal')}>中</button>
      <button class:on={prefs.measure === 'wide'} onclick={() => set('measure', 'wide')}>長</button>
    </div>
  </div>
  <div class="opt">
    <span>段落間距</span>
    <div class="seg">
      <button onclick={() => set('spacing', Math.max(0, gap() - 0.25))} aria-label="段距變小">緊</button>
      <b class="cond">{prefs.spacing === 'book' ? '書' : prefs.spacing.toFixed(2)}</b>
      <button onclick={() => set('spacing', Math.min(3, gap() + 0.25))} aria-label="段距變大">鬆</button>
      <button class:on={prefs.spacing === 'book'} onclick={() => set('spacing', 'book')}>照書本</button>
    </div>
  </div>
  <div class="opt">
    <span>首行縮排</span>
    <div class="seg">
      <button class:on={prefs.indent === 'on'} onclick={() => set('indent', 'on')}>縮兩字</button>
      <button class:on={prefs.indent === 'book'} onclick={() => set('indent', 'book')}>照書本</button>
      <button class:on={prefs.indent === 'off'} onclick={() => set('indent', 'off')}>不縮</button>
    </div>
  </div>
  <div class="opt">
    <span>對齊</span>
    <div class="seg">
      <button class:on={prefs.align === 'justify'} onclick={() => set('align', 'justify')}>左右對齊</button>
      <button class:on={prefs.align === 'book'} onclick={() => set('align', 'book')}>照書本</button>
      <button class:on={prefs.align === 'start'} onclick={() => set('align', 'start')}>靠左</button>
    </div>
  </div>
  <div class="opt">
    <span>原書樣式<small>書自己設的整頁留白、底色、文字色、字級、行高。選 Tandem 就照上面的設定</small></span>
    <div class="seg">
      <button class:on={!prefs.bookStyle} onclick={() => set('bookStyle', false)}>Tandem</button>
      <button class:on={prefs.bookStyle} onclick={() => set('bookStyle', true)}>照書本</button>
    </div>
  </div>
</div>

<style>
  h3 {
    font-size: 13px;
    letter-spacing: 0.12em;
    color: var(--ink-3);
    margin: 20px 18px 6px;
  }
  .vp h3:first-child {
    margin-top: 12px;
  }
  .swatches {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: 8px;
    padding: 4px 18px 10px;
  }
  .sw {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 6px;
    padding: 6px 4px 8px;
    font-size: 13px;
    color: var(--ink);
    border: 1.5px solid var(--rule);
  }
  .sw.on {
    border-color: var(--ink);
    border-width: 2.5px;
    font-weight: 700;
  }
  .chip {
    width: 52px;
    height: 36px;
    display: grid;
    place-items: center;
    border: 1px solid var(--rule);
  }
  .chip b {
    width: 30px;
    height: 24px;
    display: grid;
    place-items: center;
    font-size: 13px;
  }
  .sys .chip {
    display: flex;
    padding: 0;
  }
  .sys .chip i {
    flex: 1;
    height: 100%;
  }
  .opt {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    padding: 11px 18px;
    border-bottom: 1px solid var(--rule);
    font-size: 15px;
    color: var(--ink);
  }
  .note {
    padding: 4px 18px 10px;
    font-size: 13px;
    color: var(--ink-3);
  }
  .opt small {
    display: block;
    font-size: 12px;
    color: var(--ink-3);
  }
  .seg {
    flex: none;
    display: flex;
    align-items: center;
    border: 1.5px solid var(--ink);
  }
  .seg button {
    min-height: 44px;
    min-width: 44px;
    padding: 6px 12px;
    font-size: 14px;
    color: var(--ink);
  }
  .seg button.on {
    background: var(--ink);
    color: var(--card);
  }
  .seg b {
    padding: 0 8px;
    font-size: 16px;
    min-width: 2.6em;
    text-align: center;
  }
</style>
