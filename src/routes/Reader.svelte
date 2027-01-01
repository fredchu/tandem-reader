<script lang="ts">
  import { onMount, onDestroy, tick } from 'svelte'
  import { Book, getS2T, convertTree, type Item, type Mark } from '../reader/engine'
  import { getJson, pickPos as newest, cachedJson, send, savePos, localPos, beacon, flush, conn, plainError, type Pos } from '../lib/api'
  import { sharingEnabled, getShare, putShare, deleteShare, shareText, type ShareView } from '../lib/api'
  import { native, nativeOwns, matches, loadFor } from '../reader/native'
  import { indexWords } from '../../shared/mark-index'
  import { canSave } from '../lib/search'
  import { browser, subscribePlayer, player, now, toast, go, takeHit } from '../lib/session.svelte'
  import { prefs, savePrefs } from '../lib/prefs.svelte'
  import { catNo, stripes, fmtTime } from '../lib/catno'
  import { openNativeItem, clearing, changed, deleting, newer, unavailable, isSaved, audioProgress, saveItem, removeItem, keepRecent, cacheMarks, marksUrl } from '../lib/offline'
  import Icon from '../ui/Icon.svelte'
  import Unfull from '../ui/Unfull.svelte'
  import Refresh from '../ui/Refresh.svelte'
  import { screen, toggleFull } from '../lib/fullscreen.svelte'
  import Reels from '../ui/Reels.svelte'
  import ViewPanel from '../ui/ViewPanel.svelte'
  import { guestCode } from '../lib/guest'
  import { pubText } from '../../shared/text'

  let { id }: { id: string } = $props()
  // 訪客模式：只能讀分享的這一篇，不能寫、不記進度、沒有聲音。id 就是分享碼
  const guest = !!guestCode
  // App 按書籍 id 重建閱讀器，只在建立時取走一次。
  // svelte-ignore state_referenced_locally
  const hit = guest ? null : takeHit(id)
  let viewing = $state(!!hit)
  let original: Pos | null = null
  let previewCue = -1
  let readyToRead = $state(false)
  let guestMarks = $state(true) // 分享帶不帶劃線：不帶就整個劃線分頁不顯示

  let item = $state<Item | null>(null)
  let err = $state('')
  let errKind = $state('')
  let host: HTMLElement
  let root: HTMLElement
  let styleHost: HTMLElement
  let book = $state.raw<Book | null>(null)
  let ch = $state(0)
  let curSub = $state(-1)
  let toc = $state<HTMLOListElement>()
  let imageView = $state<{ src: string; alt: string } | null>(null)
  // 放大倍率用「第幾格」記：每格 1.25 倍，0 格＝縮到螢幕大小
  const ZOOM_STEP = 1.25, ZOOM_MIN = -6, ZOOM_MAX = 10
  let imageStep = $state(0)
  let imageBaseW = 0
  let imageZoom = $state<HTMLDivElement>()
  let imageClose = $state<HTMLButtonElement>()
  let imageToggle = $state<HTMLButtonElement>()
  let imageFocus: HTMLElement | null = null

  async function openImage(el: Element) {
    const src = el instanceof HTMLImageElement ? el.currentSrc || (el.getAttribute('src') ? el.src : '')
      : el.getAttribute('href') || el.getAttributeNS('http://www.w3.org/1999/xlink', 'href') || ''
    if (!src) return
    imageFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null
    imageStep = 0
    imageView = { src, alt: el.getAttribute('alt') || el.getAttribute('aria-label') || '圖片' }
    await tick()
    imageClose?.focus()
  }
  function zoomImage(to: number) {
    const img = imageToggle?.querySelector('img')
    if (!img) return
    if (imageStep === 0) imageBaseW = img.clientWidth
    if (!imageBaseW) return
    imageStep = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, to))
  }
  function closeImage() {
    imageView = null
    if (imageFocus?.isConnected) imageFocus.focus({ preventScroll: true })
    imageFocus = null
  }

  // 只捲目錄的容器，以 nearest 方式露出目前條目，不牽動內文或整頁
  $effect(() => {
    const visible = sheet === 'toc' || (wide && !sheet)
    const chapter = ch
    const sub = curSub
    const list = toc
    if (!visible || !list) return
    let cancelled = false
    tick().then(() => {
      if (cancelled) return
      const chapterEntry = list.querySelector<HTMLElement>(`button[data-ch="${chapter}"].on`)
      const entry = sub >= 0 ? chapterEntry?.parentElement?.querySelector<HTMLElement>('.subs .on') : chapterEntry
      const scroller = list.parentElement
      if (!entry || !scroller) return
      const box = scroller.getBoundingClientRect()
      const rect = entry.getBoundingClientRect()
      // 不在清單中間那六成裡就捲到正中間：貼在邊上只露半行，看不出是哪一節
      const mid = rect.top + rect.height / 2 - box.top - scroller.clientTop
      const h = scroller.clientHeight
      if (mid < h * 0.2 || mid > h * 0.8) scroller.scrollTop += mid - h / 2
    })
    return () => { cancelled = true }
  })
  let chFrac = $state(0)
  let cue = $state(-1)
  let loading = $state(true)
  let sheet = $state<'' | 'toc' | 'marks' | 'view'>('')
  let wideScreen = $state(matchMedia('(min-width: 1080px)').matches)
  // 側欄固定在右邊＝寬螢幕而且沒收起來；收起來時目錄改成跟手機一樣從下面拉出來
  const wide = $derived(wideScreen && prefs.sidebar)
  const fake = $derived(screen.fake)
  const full = $derived(screen.real || screen.fake)
  function toggleSidebar() {
    prefs.sidebar = !prefs.sidebar
    // 在固定側欄點過分頁（目錄／畫線／顯示）時 sheet 有值；不清掉的話，收起側欄後它會變成從下面拉出來
    sheet = ''
    savePrefs()
  }
  // 點內文中間：窄螢幕開關邊欄；寬螢幕收起／打開右邊的側欄
  function toggleChrome() {
    if (wideScreen) return toggleSidebar()
    sheet = sheet ? '' : 'toc'
  }
  function toggleDeck() {
    prefs.controls = !prefs.controls
    savePrefs()
  }
  let marks: Mark[] = $state([])
  let pins: { mark: Mark; top: number }[] = $state([])
  let tabY = $state(-1)
  let tabH = $state(0)
  let away = $state(false) // 正在唸的段落不在畫面上
  let pending = $state(-1) // 停著時點了某段，問要不要從這裡唸
  let sel = $state<{ start: number; end: number; quote: string } | null>(null)
  // 選取剛消失時留住的那一份：Vision Pro（看＋捏）與部分 iOS 版本，按畫線按鈕的過程中瀏覽器就把選取清掉了，
  // 先後順序不一定（可能比按下事件還早）。所以在選取消失當下就留住，工具列也靠它撐住，不然一清就消失、點擊落空
  let held = $state<{ start: number; end: number; quote: string } | null>(null)
  let heldCh = -1
  let heldTimer = 0
  function dropHeld() {
    held = null
    clearTimeout(heldTimer)
  }
  let picked = $state<Mark | null>(null)
  let editing = $state<{ mark: Mark | null; draft: { start: number; end: number; quote: string } | null; text: string } | null>(null)
  let saving = $state(-1)
  let notice = $state('')
  function syncOffline() {
    if (!item || guest) return
    notice = clearing(id) ? deleting : changed(id, item.audio?.url) ? newer : notice === unavailable ? unavailable : ''
    offline = !notice && isSaved(id)
    downloading = offline ? null : audioProgress(id, item.audio?.url)
  }
  let offline = $state(false)
  let downloading = $state<number | null>(null)
  let simplified = $state(false)
  let online = $state(navigator.onLine)
  let flow = $state<'y' | 'cols' | 'vrl' | 'page'>('y')
  let bookVertical = $state(false)
  let canColumns = $state(false)
  let oneCol = $state(false)

  const mine = $derived(!!item?.audio && now.id === id && (!native || matches(
    { bookId: now.id, audioId: now.audioId, audioUrl: now.audioUrl }, id, item.audio)))
  const playing = $derived(mine && (now.state === 'playing' || now.state === 'loading'))
  const time = $derived(mine ? now.time : (item?.progress?.sec ?? 0))
  const duration = $derived(item?.audio?.duration ?? 0)
  const chCount = $derived(item ? (item.kind === 'epub' ? item.chapters.length : 1) : 1)
  const totalChars = $derived(item ? item.chapters.reduce((s, c) => s + (c.chars || 0), 0) : 0)
  const overall = $derived.by(() => {
    if (!item) return 0
    if (item.audio && duration && (mine || item.kind === 'audio')) return Math.min(1, time / duration)
    if (item.kind !== 'epub' || !totalChars) return chFrac
    let before = 0
    for (let i = 0; i < ch; i++) before += item.chapters[i].chars || 0
    return Math.min(1, (before + chFrac * (item.chapters[ch]?.chars || 0)) / totalChars)
  })
  // 計數器＝還要多久：有聲書照聲音剩下的長度；沒聲音的照字數估（中文每分鐘約 500 字、英文約 1200 個字母）
  let docChars = $state(0)
  // 有聲書一律照聲音算：還沒按播放時，用聲音總長乘上還沒讀的比例
  const byAudio = $derived(!!(item?.audio && (duration || item.audio.duration)))
  const perMin = $derived(item?.lang === 'zh' ? 500 : item?.lang === 'bi' ? 700 : 1200)
  const remain = $derived.by(() => {
    if (!item) return 0
    if (byAudio) return mine || item.kind === 'audio' ? Math.max(0, (duration || item.audio!.duration) - time) : (duration || item.audio!.duration) * (1 - overall)
    const total = totalChars || docChars
    return ((total * (1 - overall)) / perMin) * 60
  })
  const counter = $derived.by(() => {
    const m = Math.min(99 * 60 + 59, Math.round(remain / 60))
    return String(Math.floor(m / 60)).padStart(2, '0') + String(m % 60).padStart(2, '0')
  })
  const remainText = $derived.by(() => {
    const m = Math.round(remain / 60)
    const t = m >= 60 ? `${Math.floor(m / 60)} 小時 ${m % 60} 分` : `${m} 分鐘`
    return overall >= 0.999 ? '讀完了' : `${byAudio ? '還要聽' : '大約還要讀'} ${t}`
  })
  // A 面＝前半本、B 面＝後半本：過了一半就翻面，跟卡帶一樣
  const side = $derived(overall < 0.5 ? 'A' : 'B')
  const sideText = $derived(side === 'A' ? '前半本' : '後半本')
  // 狀態各有名字和記號（記號形狀見 .state 樣式），不只靠顏色
  const stateKey = $derived.by(() => {
    if (err && !item) return 'error'
    if (notice) return notice === unavailable ? 'nonet' : 'loading'
    if (mine && now.state === 'playing') return 'playing'
    if (saving >= 0) return 'saving'
    if (!online) return offline ? 'offline' : 'nonet'
    return mine ? now.state : 'idle'
  })
  const stateName = $derived(
    notice || ({
      playing: '播放中',
      saving: `存到手機 ${Math.max(0, saving)}%`,
      offline: '離線・已存手機',
      nonet: '沒有網路',
      idle: item?.audio ? '可播放' : offline ? '已存手機' : '閱讀中',
      loading: '準備中',
      paused: '暫停',
      holding: '背景暫停',
      error: err && !item ? '讀不到' : '聲音讀不到',
    } as Record<string, string>)[stateKey] || '',
  )
  const chTitle = $derived(item?.kind === 'epub' ? item.chapters[ch]?.title || `第 ${ch + 1} 段` : (item?.title ?? ''))
  const lowAlign = $derived(item?.realKind !== item?.kind)

  let userScrollUntil = 0
  let userScrolledAt = 0
  let lastPush = 0
  let lastLocal = 0

  // 訪客開書：書目、內文、劃線都走分享碼的唯讀入口；不碰手機快取、不讀進度、不存最近看過
  async function openGuest() {
    const base = `/s/${guestCode}`
    const it = await getJson<Item & { share: { marks: boolean; notes: boolean } }>(`${base}/item`)
    item = it
    guestMarks = it.share.marks
    document.title = it.title
    await tick()
    book = new Book(it, host, root, styleHost, `${base}/md`, (n) => `${base}/doc/${n}`)
    // 伺服器不送劃線 id：用順序當識別。引文是伺服器從分享出去的文字切的，別章的也有
    const got = it.share.marks ? await getJson<{ ch: number; start: number; end: number; quote: string; note?: string }[]>(`${base}/marks`) : []
    marks = book.marks = got.map((m, i) => ({ id: `g${i}`, item: '', ch: m.ch, start: m.start, end: m.end, quote: m.quote, note: m.note ?? null, color: 'line', updated: 0 }))
    await openAt(0, null)
    simplified = it.simplified
    if (it.settings.s2t) {
      book.s2t = await getS2T()
      convertTree(root, book.s2t)
      book.reindex()
    }
    pins = book.paintMarks()
  }

  onMount(async () => {
    const mq = matchMedia('(min-width: 1080px)')
    mq.onchange = () => (wideScreen = mq.matches)
    if (guest) {
      try {
        await openGuest()
      } catch (e) {
        const pe = plainError(e)
        err = pe.text
        errKind = pe.kind
      } finally {
        loading = false
      }
      return
    }
    try {
      // 離線優先：手機裡有這本的書目就先用它開書，不等網路；網路的那份回來再更新
      const opened = native ? await openNativeItem<Item & { redirect?: string }>(id) : null
      const fresh = opened ? Promise.resolve(opened.item) : getJson<Item & { redirect?: string }>(`/api/item/${id}`)
      fresh.catch(() => {})
      const cached = native ? null : await cachedJson<Item & { redirect?: string }>(`/api/item/${id}`)
      // 搜尋的位置是按伺服器最新的繁簡設定算的。
      const it = hit && cached ? await fresh.catch(() => cached) : cached ?? (await fresh)
      if (it.redirect) return go(`/r/${it.redirect}`)
      item = it
      if (it.realKind === 'md' || it.realKind === 'epub') shareLoad = loadShare()
      const markUrl = marksUrl(id, it.settings.s2t ?? (prefs.s2t && it.simplified))
      const freshMarks = getJson<Mark[]>(markUrl)
      freshMarks.catch(() => {})
      syncOffline()
      if (opened ? opened.cached : !cached && conn.cached) online = false // 書目是從手機快取拿的＝現在連不到伺服器
      await tick()
      book = new Book(it, host, root, styleHost)
      await Promise.all([book.loadCues(), native?.ready])
      if (native?.paused(id)) pausedGen = native.confirmed?.gen
      marks = book.marks = (cached ? (await cachedJson<Mark[]>(markUrl)) ?? (await cachedJson<Mark[]>(`/api/marks/${id}`)) : null) ?? (await freshMarks.catch(() => []))
      const pos = pickPos(it)
      seenAt = pos?.at ?? 0
      if (hit) {
        original = pos
        simplified = it.simplified
        if (it.settings.s2t ?? (prefs.s2t && simplified)) book.s2t = await getS2T()
        previewCue = hit.sec == null ? -1 : cueOf(hit.sec)
        const c = previewCue < 0 ? hit.ch : book.chapterOfCue(previewCue)
        await openAt(c, { ch: c, at: 0, off: hit.off ?? undefined, frac: hit.frac ?? undefined })
        if (!root?.isConnected) return
        const sentence = previewCue < 0 ? null : book.cueRange(previewCue)
        if (sentence && !book.inView(sentence)) book.scrollToRange(sentence, 'center', false)
        book.flash(hit.off, indexWords(hit.match), sentence)
        readyToRead = true
      } else if (mine && (native ? playing : player.time)) {
        await openAt(book.chapterOfCue(cueOf(player.time)), null)
        follow(cueOf(player.time), true)
      } else if (pos) {
        const c = it.audio && pos.cue != null ? book.chapterOfCue(pos.cue) : (pos.ch ?? 0)
        await openAt(c, pos)
      } else await openAt(0, null)
      // 簡體偵測要看原文：先照原樣載入，判斷完再決定要不要轉
      // 字典 1 MB：只有伺服器判定是簡體、或這本手動打開轉換時才下載
      simplified = it.simplified
      if (!hit && (it.settings.s2t ?? (prefs.s2t && simplified))) {
        const f = await getS2T()
        book.s2t = f
        convertTree(root, f)
        book.reindex()
        pins = book.paintMarks()
        if (cue >= 0) placeTab(book.highlight(cue))
      }
      if (cached) void refresh(fresh, freshMarks, pos)
      // 連線時打開的，順手把內文存進手機，飛航模式下也打得開
      if (navigator.onLine) void keepRecent(id)
    } catch (e) {
      const pe = plainError(e)
      err = pe.text
      errKind = pe.kind
    } finally {
      loading = false
    }
  })

  // 先用手機快取開書之後：拿到網路的那份就換上最新的畫線；別台裝置讀得比較新、而且還沒動過，就跳過去
  async function refresh(fresh: Promise<Item>, freshMarks: Promise<Mark[]>, opened: Pos | null) {
    const m = await freshMarks.catch(() => null)
    if (m && book) {
      marks = book.marks = m
      pins = book.paintMarks()
    }
    const it = await fresh.catch(() => null)
    if (!it || !book || !item) return
    online = !conn.cached
    item.progress = it.progress
    const p = it.progress as Pos | null
    if (hit) return
    if (p && lastLocal === 0 && !(mine && player.time) && p.at > (opened?.at ?? 0)) {
      const c = it.audio && p.cue != null ? book.chapterOfCue(p.cue) : (p.ch ?? 0)
      await openAt(c, p)
    }
  }

  function pickPos(it: Item): Pos | null {
    const p = newest(id, it.progress)
    if (native && it.audio && p?.sec != null && p.cue == null && book?.cues.length) {
      const cue = cueOf(p.sec)
      return { ...p, cue, ch: book.chapterOfCue(cue) }
    }
    return p
  }

  function cueOf(t: number) {
    const cues = book?.cues ?? []
    let lo = 0
    let hi = cues.length - 1
    let ans = 0
    while (lo <= hi) {
      const mid = (lo + hi) >> 1
      if (cues[mid].start <= t) {
        ans = mid
        lo = mid + 1
      } else hi = mid - 1
    }
    return ans
  }

  async function openAt(n: number, pos: Pos | null) {
    if (!book) return
    if (native) pending = -1
    loading = true
    curSub = -1
    anchor = -1 // 換章了，舊章的位置不能拿來對
    // 舊章的選取位移對新章沒意義：先清掉，換章後的 selectionchange 才不會把它留成 held
    sel = null
    dropHeld()
    const ok = await book.show(n)
    loading = false
    if (!ok || !root?.isConnected) return
    ch = n
    docChars = book.ix?.T.length ?? 0
    await applyFlow()
    book.resetScroll()
    pins = book.paintMarks()
    tabY = -1
    if (pos?.cue != null && book.hasCue(pos.cue)) {
      // 聲音那句只畫底色；畫面照「讀到哪個字」對：長段落的句子從前幾頁就開始，對句子會退回好幾頁
      cue = pos.cue
      const r = book.highlight(cue)
      if (pos.off != null) book.scrollToOff(pos.off)
      else if (r) book.scrollToRange(r, 'center', false)
      placeTab(r)
    } else if (pos?.off != null) {
      book.scrollToOff(pos.off)
    } else if (pos?.frac != null) {
      book.frac = pos.frac
    }
    updateFrac()
    updateCurSub()
  }

  // 決定這一章用哪種方向：直排（照書本或手動）＞雙欄（螢幕夠寬）＞上下捲
  async function applyFlow() {
    if (!book || !item) return
    book.stopAnim() // 換版面前停下翻頁動畫，不然它會把舊位置寫回新版面
    flow = book.flow = 'y'
    await tick()
    if (!root?.isConnected || !host) return // 已經離開這本書
    const probe = root.querySelector('p') ?? root
    bookVertical = /vertical/.test(getComputedStyle(root).writingMode) || /vertical/.test(getComputedStyle(probe).writingMode)
    const v = prefs.vertical === 'on' || (prefs.vertical === 'book' && bookVertical)
    // 有聲文章也能單欄翻頁（跟讀時整頁翻過去）；雙欄仍只給沒有聲音的書
    const canPage = !v && !item.imageBook
    canColumns = canPage && item.kind !== 'audio' && host.clientWidth >= 820
    // 單欄保持上下文流，翻頁時對齊完整文字行，避免 iOS 多欄選取問題
    const two = canColumns && prefs.layout === 'columns'
    oneCol = canPage && !two && prefs.layout === 'pages'
    flow = book.flow = v ? 'vrl' : two ? 'cols' : oneCol ? 'page' : 'y'
    await tick()
    book.padCols()
    book.clip()
  }

  // 改了字級、版面等設定：記住讀到哪，重排後回到同一處
  let anchor = -1
  let anchorTimer = 0
  let subTimer = 0
  function updateCurSub() {
    const subs = item?.chapters[ch]?.subs
    if (!book || loading || book.ch !== ch || !subs?.length) {
      curSub = -1
      return
    }
    let current = -1
    const off = book.topPos().off
    for (let j = 0; j < subs.length; j++) {
      const el = root.querySelector(`[id="${CSS.escape(subs[j].id)}"]`)
      if (!el) continue
      const start = book.elementOffset(el)
      if (start >= 0 && start <= off) current = j
    }
    curSub = current
  }
  async function relayout() {
    if (!book) return
    const tp = (flow === 'cols' || flow === 'page') && anchor >= 0 ? { off: anchor } : book.topPos()
    await applyFlow()
    book.scrollToOff(tp.off)
    anchor = flow === 'cols' || flow === 'page' ? tp.off : -1
    pins = book.paintMarks()
    placeTab(cue >= 0 ? book.cueRange(cue) : null)
    updateFrac()
  }

  function placeTab(r: Range | null) {
    if (!r || flow !== 'y') {
      tabY = -1
      return
    }
    const rects = r.getClientRects()
    if (!rects.length) return
    const top = rects[0].top - root.getBoundingClientRect().top
    const bottom = rects[rects.length - 1].bottom - root.getBoundingClientRect().top
    tabY = top
    tabH = bottom - top
  }

  // 聲音走到第 i 段：換章、畫底色、跟著捲
  async function follow(i: number, force = false) {
    if (viewing || !book || (i === cue && !force)) return
    cue = i
    if (!book.hasCue(i) && item?.kind === 'epub') {
      const c = book.chapterOfCue(i)
      if (c !== ch && (Date.now() > userScrollUntil || force)) await openAt(c, null)
    }
    const r = book.highlight(i)
    placeTab(r)
    if (!r) return
    const visible = document.visibilityState === 'visible'
    if (visible && (force || Date.now() > userScrollUntil) && !book.inView(r)) {
      book.scrollToRange(r, 'center', !prefs.eink)
    } else if (visible && Date.now() <= userScrollUntil) {
      away = !book.inView(r)
    }
  }

  function updateFrac() {
    if (book) chFrac = book.frac
  }

  function currentPos(): Pos {
    const tp = book!.topPos()
    const p: Pos & { all?: number } = { ch, off: tp.off, ctx: tp.ctx, frac: tp.frac, at: Date.now() }
    if (item?.audio && playing) {
      p.cue = cue >= 0 ? cue : undefined
      p.sec = player.time
    } else if (item?.audio) {
      // 沒在播：讀到哪，聲音就記到哪，下次按播放從這裡唸
      const r = cue >= 0 ? book!.cueRange(cue) : null
      const i = native && pending >= 0 && book!.hasCue(pending) ? pending : r && book!.inView(r) ? cue : book!.topCue()
      if (i >= 0) {
        p.cue = i
        p.sec = mine && i === cue ? player.time : book!.cues[i].start
      }
    }
    p.all = overall
    return p
  }

  // 離開這本書時畫面已經在拆，量不到頁面大小：這時算出來的位置一律是「章末、讀完」，會蓋掉真正讀到的地方。
  // 所以量得到時才算，量不到就用最後一次量得到的位置
  let lastGood: Pos | null = null
  const measurable = () => !!host?.isConnected && host.clientWidth > 0 && host.clientHeight > 0
  function rememberPos() {
    if (!viewing && book && item && !loading && book.ch >= 0 && measurable()) lastGood = currentPos()
  }
  function save(push: boolean, startCue = -1) {
    if (!canSave(guest, viewing) || !book || !item || loading || book.ch < 0 || (native && !native.readyReceived)) return
    if (nativeOwns(id) && !readMoved) { moved = false; return }
    const p: (Pos & { all?: number }) | null = measurable() ? currentPos() : lastGood
    if (!p) return
    // 首次載入聲音時，瀏覽器要等 metadata 到了才真的跳秒數。
    if (startCue >= 0) {
      p.cue = startCue
      p.sec = book.cues[startCue].start
      if (duration) p.all = Math.min(1, p.sec / duration)
    }
    lastGood = p
    if (native && nativeOwns(id)) {
      if (readMoved && native.readPos(id, p, mine)) readMoved = false
      moved = false
      return
    }
    savePos(id, p, push)
    seenAt = Math.max(seenAt, p.at)
    moved = false
    lastLocal = Date.now()
    if (push) lastPush = Date.now()
  }

  // 只有使用者自己捲才算閱讀進度；程式捲動不算，免得蓋掉別台裝置的進度
  // 這個畫面上次存檔後有沒有被讀過（捲動、翻頁、播放）。沒動過的畫面切走或關掉時不存，
  // 免得另一個分頁或手機上停在舊位置的畫面，用「現在」的時間把別處新的進度蓋掉
  let readMoved = false
  let moved = false
  // 這個畫面看過的最新進度時間：回到前景時，別處比它新才跳過去
  let seenAt = 0
  const markRead = () => {
    if (!viewing && native?.paused(id)) readMoved = true
  }
  const markUser = () => {
    if (viewing) { pending = -1; return }
    markRead()
    moved = true
    userScrollUntil = Date.now() + 6000
    userScrolledAt = Date.now()
    pending = -1
  }
  let scrollTimer = 0
  let clipTimer = 0
  let goodTimer = 0
  function onScroll() {
    updateFrac()
    clearTimeout(subTimer)
    subTimer = window.setTimeout(updateCurSub, 120)
    clearTimeout(goodTimer)
    goodTimer = window.setTimeout(rememberPos, 150)
    if (flow === 'cols' || flow === 'page') {
      // 記住這頁開頭是第幾個字：版面寬度一變，要在畫面更新前跳回同一頁
      clearTimeout(anchorTimer)
      anchorTimer = window.setTimeout(() => book && (anchor = book.topPos().off), 120)
    }
    if (flow === 'vrl' || flow === 'page') {
      // 手指滑動停下來後，重新遮掉左緣被切到的那一行
      clearTimeout(clipTimer)
      clipTimer = window.setTimeout(() => book?.clip(), 140)
    }
    if (book && cue >= 0) {
      const r = book.cueRange(cue)
      away = !!r && playing && !book.inView(r)
    }
    if (viewing || Date.now() - userScrolledAt > 1500) return
    clearTimeout(scrollTimer)
    scrollTimer = window.setTimeout(() => {
      if (!playing) save(true)
    }, 900)
  }

  // ---------- 播放器 ----------
  let pausedGen: number | undefined
  let following = false
  function playerChanged() {
    if (viewing) return
    if (native) {
      const gen = native.paused(id) ? native.confirmed?.gen : undefined
      if (gen !== pausedGen) {
        pausedGen = gen
        readMoved = moved = false
        clearTimeout(scrollTimer)
        clearTimeout(goodTimer)
        userScrolledAt = 0
      }
      if (!playing) { following = false; return }
      pending = -1
      if (!book || !book.cues.length || loading) return
      if (!following) userScrollUntil = 0
      void follow(cueOf(now.time), !following)
      following = true
      return
    }
    if (!mine || !book || loading || book.ch < 0 || !book.cues.length) return
    if (playing) moved = true
    const i = cueOf(now.time)
    if (i !== cue) follow(i)
    if (Date.now() - lastLocal > 4000) save(Date.now() - lastPush > 20000)
  }
  function ensureMine(autoplay = false, startCue = -1) {
    if (!item?.audio) return false
    if (!mine) {
      const audio = item.audio
      const r = cue >= 0 ? book!.cueRange(cue) : null
      const i = r && book!.inView(r) ? cue : book!.topCue()
      const p = pickPos(item)
      const start = startCue >= 0 ? book!.cues[startCue].start
        : i >= 0 ? (i === cue && p?.cue === cue && p.sec != null ? p.sec : book!.cues[i].start)
        : (p?.sec ?? 0)
      if (native) {
        readMoved = moved = false
        native.load(loadFor(item, audio, id, start, autoplay))
        return true
      }
      browser!.load(audio.url, { title: item.title, artist: item.author, artwork: item.cover ?? undefined })
      now.id = id
      now.title = item.title
      now.author = item.author
      now.duration = audio.duration
      player.seek(start)
    }
    if (browser) browser.keepAlive = prefs.keepAlive
    return true
  }
  async function returnToOriginal() {
    if (!book || !item || loading) return
    pending = previewCue = cue = -1
    back = null
    const c = item.audio && original?.cue != null ? book.chapterOfCue(original.cue) : original?.ch ?? 0
    try {
      await openAt(c, original)
    } catch {
      loading = false
      toast('原本那一章打不開，請檢查網路後再試')
    }
    if (book.ch !== c) return // 沒換過去就還在查看中，再捲也不會蓋掉進度
    // 回到原本的地方就恢復平常的閱讀，接著讀下去要照常存進度
    viewing = false
  }

  function visibleCue() {
    if (!book) return -1
    const r = previewCue >= 0 ? book.cueRange(previewCue) : null
    return r && book.inView(r) ? previewCue : book.topCue()
  }

  function startReading() {
    if (!book || loading || !readyToRead) return
    const i = visibleCue()
    // 同一本已在播放或暫停：先把聲音對到畫面，不能把舊秒數和新文字位置一起存。
    if (mine && i < 0 && playing) {
      // 這一章沒有對應的聲音，暫停後才改存文字位置。
      player.pause()
      if (playing) {
        toast('正在暫停播放，請再按一次「從這裡讀」')
        return
      }
    }
    if (mine && i >= 0) player.seek(book.cues[i].start, playing)
    viewing = false
    back = null
    pending = -1
    cue = i
    markUser()
    save(true, i)
  }

  function toggle() {
    if (viewing) {
      if (!readyToRead || loading || !item?.audio) return
      if (playing) return player.pause()
      const i = visibleCue()
      if (i >= 0) playCue(i)
      else toast('這一頁沒有對應的聲音')
      return
    }
    if (native) pending = -1
    if (native && !mine) {
      if (readMoved) save(true)
      ensureMine(true)
      return
    }
    if (!ensureMine()) return
    if (native && readMoved) save(true)
    if (!playing) {
      userScrollUntil = 0
      away = false
    }
    player.toggle()
    if (!playing) save(true)
  }
  function jump(d: number) {
    if (viewing || !ensureMine()) return
    userScrollUntil = 0
    player.jump(d)
  }
  function playCue(i: number) {
    if (viewing) {
      if (!readyToRead || loading || !book?.cues[i]) return
      if (mine) player.seek(book.cues[i].start, true)
      else {
        if (!ensureMine(true, i)) return
        browser?.play()
      }
      back = null
      viewing = false
      pending = -1
      void follow(i, true)
      save(true, i)
      return
    }
    if (!ensureMine() || !book) return
    pending = -1
    userScrollUntil = 0
    away = false
    cue = -1
    follow(i, true)
    player.seek(book.cues[i].start, true)
  }
  // 拉磁帶：放開才跳（拉的途中只預覽時間），內文跟著跳到那一段；沒在播就停在那裡等你按播放
  let scrubbing = $state(false)
  let scrubVal = $state(0)
  const audioDur = $derived(duration || item?.audio?.duration || 0)
  const tapePos = $derived(scrubbing ? scrubVal : byAudio && (mine || item?.kind === 'audio') ? time : audioDur * overall)
  function seekTo(t: number) {
    scrubbing = false
    if (viewing) return
    rememberJump() // 先記：還沒載入聲音時只記文字位置
    if (!ensureMine()) return
    pending = -1
    userScrollUntil = 0
    away = false
    readMoved = false
    player.seek(t, playing)
    if (native && !playing) void follow(cueOf(t), true)
    save(true)
  }
  function backToNow() {
    if (!book || cue < 0) return
    userScrollUntil = 0
    away = false
    follow(cue, true)
  }
  function playFromHere() {
    if (!book) return
    const r = host.getBoundingClientRect()
    const i = book.cueAtPoint(r.left + r.width / 2, r.top + 40)
    if (i >= 0) playCue(i)
  }

  // ---------- 點內文 ----------
  async function jumpToAnchor(n: number, id: string) {
    if (!book) return
    rememberJump()
    if (native) pending = -1
    markRead()
    if (n !== ch) await openAt(n, null)
    const el = id ? root.querySelector(`[id="${CSS.escape(id)}"]`) : null
    // 用引擎捲動：雙欄要對齊整頁、直排要對齊行，瀏覽器內建的 scrollIntoView 會停在兩頁中間
    if (el) {
      const r = document.createRange()
      r.selectNodeContents(el)
      book.scrollToRange(r, 'top', false)
    }
    save(true)
    updateCurSub()
  }

  async function onClick(e: MouseEvent) {
    if (!book) return
    // 卡片上的提示列、按鍵自己處理，不當成點內文
    if ((e.target as Element).closest('button, input, label, [data-ui]')) return
    const image = (e.target as Element).closest('img, image')
    const contentImage = image && root.contains(image) ? image : null
    const a = (e.target as Element).closest('a')
    if (a) {
      const target = a.getAttribute('data-ch')
      const href = a.getAttribute('href') ?? ''
      if (target != null) {
        e.preventDefault()
        await jumpToAnchor(Number(target), href.slice(1))
        return
      }
      if (!contentImage) return
      // 外部連結包著圖片：不管接下來是取消反白還是看圖，都不跳去外部網頁
      e.preventDefault()
    }
    if (getSelection()?.isCollapsed === false) return
    if (hadSel || Date.now() - selGoneAt < 500) {
      hadSel = false
      selGoneAt = 0
      getSelection()?.removeAllRanges()
      sel = null
      dropHeld()
      return
    }
    const hr = host.getBoundingClientRect()
    const x = (e.clientX - hr.left) / hr.width
    // 翻頁的版面：左右三成永遠是翻頁，壓在圖表上也一樣（整頁寬的圖會把翻頁區整個吃掉）；圖片只從中間點開
    const turnZone = flow !== 'y' && (x < 0.3 || x > 0.7)
    if (contentImage && !turnZone) {
      e.preventDefault()
      await openImage(contentImage)
      return
    }
    const m = book.markAtPoint(e.clientX, e.clientY)
    if (m && guest) {
      // 訪客：點到有備註的劃線就看備註（唯讀）；沒備註的劃線當一般內文
      if (m.note) return void (editing = { mark: m, draft: null, text: m.note })
    } else if (m) {
      picked = m
      return
    }
    // 翻頁的版面：點左三成、右三成翻頁，點中間開關邊欄（電子書閱讀器的慣例）；點到畫線還是打開畫線
    // 捲動版面：沒有聲音的書點中間也開關邊欄；有聲書點句子是「從這句開始唸」，保留
    if (picked) return void (picked = null)
    if (flow !== 'y') {
      if (x < 0.3) return page(flow === 'vrl' ? 1 : -1)
      if (x > 0.7) return page(flow === 'vrl' ? -1 : 1)
      return toggleChrome()
    }
    if (!item?.audio) return toggleChrome()
    picked = null
    if (!item?.audio) return
    const i = book.cueAtPoint(e.clientX, e.clientY)
    if (i < 0) return
    if (playing && !viewing) playCue(i)
    else {
      pending = i
      markRead()
      if (readMoved) save(true)
    }
  }

  // ---------- 畫線與備註 ----------
  // 手指一碰，系統就先把反白取消，等 click 進來時已經看不出剛才有反白。
  // 所以按下那一刻先記住；有反白（或剛被取消）時，這一下只負責取消，不翻頁、不開選單
  let hadSel = false
  let selGoneAt = 0
  function onPressDown() {
    book?.stopAnim()
    hadSel = !!sel || getSelection()?.isCollapsed === false
    // 按在內文上不是要按工具列（工具列在 main 外）
    dropHeld()
  }
  function onSelChange() {
    const was = sel
    sel = book?.selectionMark() ?? null
    if (sel) {
      picked = null
      dropHeld()
    } else if (was) {
      selGoneAt = Date.now()
      // 寫備註時游標進輸入框也會清掉選取，那不是要按工具列
      if (editing) return
      held = was
      heldCh = ch
      clearTimeout(heldTimer)
      // 1.5 秒內沒按到工具列就放掉（按下工具列會再延長）
      heldTimer = window.setTimeout(() => (held = null), 1500)
    }
  }
  function holdSel(e: PointerEvent | MouseEvent) {
    if (sel) {
      held = sel
      heldCh = ch
    }
    if (!held) return
    clearTimeout(heldTimer)
    // 按著不放、滑走沒點到按鈕就放掉，免得工具列一直掛著
    heldTimer = window.setTimeout(() => (held = null), 3000)
    // 擋下按下的預設動作，網路上 iOS／iPadOS 常見的留住選取做法；click 照常觸發
    if (e.type === 'mousedown') e.preventDefault()
  }
  async function addMark(withNote: boolean) {
    if (!book) return
    const draft = sel ?? (heldCh === ch ? held : null)
    dropHeld()
    if (!draft) return toast('沒抓到選取的文字，請再選一次')
    if (withNote) {
      editing = { mark: null, draft, text: '' }
      return
    }
    // 先收掉反白再畫：iPhone 在反白還在時畫上的螢光標記，收掉反白後不會重畫，要點別處才出現
    getSelection()?.removeAllRanges()
    sel = null
    await createMark(draft, null)
  }
  async function createMark(d: { start: number; end: number; quote: string }, note: string | null) {
    const body = { item: id, ch, start: d.start, end: d.end, quote: d.quote, note, color: 'line' }
    const r = await send('POST', '/api/marks', body).catch(() => null)
    if (!r?.ok) return toast('畫線沒存到，檢查網路後再試一次')
    const { id: mid } = await r.json()
    marks = book!.marks = [...marks, { ...body, id: mid, updated: Date.now() } as Mark]
    void cacheMarks(id, marks, item?.settings.s2t ?? (prefs.s2t && simplified))
    pins = book!.paintMarks()
    // 下一個畫面再畫一次：iPhone 有時不會因為標記改變而重畫
    requestAnimationFrame(() => book && (pins = book.paintMarks()))
  }
  async function saveNote() {
    if (!editing || !book) return
    const text = editing.text.trim()
    if (editing.mark) {
      const m = editing.mark
      const r = await send('POST', '/api/marks', { ...m, note: text || null }).catch(() => null)
      if (!r?.ok) return toast('備註沒存到，檢查網路後再試一次')
      marks = book.marks = marks.map((x) => (x.id === m.id ? { ...x, note: text || null } : x))
    } else if (editing.draft) {
      getSelection()?.removeAllRanges()
      sel = null
      await createMark(editing.draft, text || null)
    }
    void cacheMarks(id, marks, item?.settings.s2t ?? (prefs.s2t && simplified))
    pins = book.paintMarks()
    editing = null
    picked = null
  }
  async function eraseMark(m: Mark) {
    if (m.note && !confirm('這條畫線有備註，擦掉會連備註一起刪，不能復原。要擦掉嗎？')) return
    const r = await send('DELETE', `/api/marks/${m.id}`).catch(() => null)
    if (!r?.ok) return toast('沒擦掉，檢查網路後再試一次')
    marks = book!.marks = marks.filter((x) => x.id !== m.id)
    void cacheMarks(id, marks, item?.settings.s2t ?? (prefs.s2t && simplified))
    pins = book!.paintMarks()
    // 下一個畫面再畫一次：同 createMark，iPhone 有時不會因為標記改變而重畫
    requestAnimationFrame(() => book && (pins = book.paintMarks()))
    picked = null
    editing = null
  }
  // ---------- 跳回剛才：從目錄、畫線、書內連結跳章，或拉磁帶跳時間之後，留一顆「回到剛才」以防誤按 ----------
  type Spot = { ch: number; off: number; time: number | null; label: string }
  let back = $state<Spot | null>(null)
  let backIsReturn = $state(false) // true＝按過「回到剛才」，現在這顆是「回到剛跳去的地方」
  let backTimer = 0
  function spotHere(): Spot | null {
    if (!book) return null
    const time = !viewing && item?.audio && mine ? player.time : null
    const t = item?.kind === 'epub' ? item.chapters[ch]?.title || `第 ${ch + 1} 段` : ''
    // 有聲書看時間就認得出來；沒聲音的只寫章名前幾個字，按鈕才能維持一行
    const short = t.length > 9 ? t.slice(0, 9) + '…' : t
    return { ch, off: book.topPos().off, time, label: time != null ? fmtTime(time) : short }
  }
  function rememberJump(isReturn = false) {
    const s = spotHere()
    if (!s) return
    back = s
    backIsReturn = isReturn
    clearTimeout(backTimer)
    backTimer = window.setTimeout(() => (back = null), 30000)
  }
  async function goBack() {
    const to = back
    if (!to || !book) return
    rememberJump(!backIsReturn)
    markUser()
    if (to.time != null && mine) {
      readMoved = false
      userScrollUntil = 0
      away = false
      player.seek(to.time, playing)
      if (book.chapterOfCue(cueOf(to.time)) === to.ch) return save(true)
    }
    if (to.ch !== ch) await openAt(to.ch, { ch: to.ch, off: to.off, at: 0 })
    else book.scrollToOff(to.off)
    // 只記了文字位置、聲音卻已經跳走：聲音也拉回畫面上這段
    if (!viewing && to.time == null && mine && item?.audio) {
      const i = book.topCue()
      if (i >= 0 && (!native || playing)) player.seek(book.cues[i].start, playing)
    }
    save(true)
  }

  async function gotoMark(m: Mark) {
    if (m.ch < 0) {
      editing = { mark: m, draft: null, text: m.note ?? '' }
      return
    }
    rememberJump()
    if (!wide) sheet = ''
    if (m.ch !== ch) await openAt(m.ch, null)
    book?.scrollToOff(m.start, !prefs.eink)
    markUser()
  }

  // ---------- 章節、翻頁 ----------
  async function gotoCh(n: number) {
    if (n < 0 || n >= chCount) return
    if (!wide) sheet = ''
    markUser()
    await openAt(n, null)
    save(true)
  }
  async function page(d: number) {
    if (!book) return
    markUser()
    // 單欄翻頁：動畫還在跑時先跳到終點，下面判斷章首章尾才不會讀到半路的位置
    if (flow === 'page') book.stopAnim()
    // 翻到章尾再往後＝下一章；章首再往前＝上一章的最後一頁
    if (d > 0 && book.atEnd() && ch < chCount - 1) return gotoCh(ch + 1)
    if (d < 0 && book.atStart() && ch > 0) {
      await gotoCh(ch - 1)
      book.frac = 1
      return updateFrac()
    }
    book.page(d, prefs.pageAnim && !prefs.eink && !matchMedia('(prefers-reduced-motion: reduce)').matches)
  }

  // ---------- 顯示設定 ----------
  let share = $state<ShareView | null>(null)
  let shareLoad: Promise<void> | undefined
  let canShare = $state(false)
  let shareBusy = $state(false)
  async function loadShare() {
    try {
      if (!(await sharingEnabled())) return
      share = await getShare(id)
      canShare = true
    } catch {
      // 離線時無法確認分享狀態，不顯示開關。
    }
  }

  async function changeShare(input: HTMLInputElement | null, option: 'enabled' | 'marks' | 'notes' | 's2t') {
    if (!item || shareBusy) return
    const checked = input?.checked
    // 伺服器確認後才顯示新狀態。
    if (input) input.checked = !input.checked
    shareBusy = true
    try {
      if (option === 'enabled' && share) {
        // 回 false＝這個碼已經不在了。別的分頁可能關掉後又重開了新碼：問伺服器現況，照實顯示，不能當成已關閉
        if (await deleteShare(share.code)) share = null
        else {
          share = await getShare(id)
          if (share) toast('別的分頁重開過分享，網址已換新；要關掉請再按一次')
        }
      } else {
        // 其他分頁可能已撤銷或重開分享，只有明確開啟才可建立新碼。
        if (option !== 'enabled') {
          const code = share?.code
          share = await getShare(id)
          if (!share || share.code !== code) return
        }
        const marks = option === 'marks' ? !!checked : share?.marks ?? true
        share = await putShare(id, {
          marks,
          notes: marks && (option === 'notes' ? !!checked : share?.notes ?? true),
          s2t: item.settings.s2t ?? (prefs.s2t && simplified),
        })
      }
    } catch {
      toast('無法更新分享，請重新確認分享狀態')
    } finally {
      shareBusy = false
    }
  }

  // App（iPhone／Vision Pro）裡才有：交給原生跳系統分享選單；文字照預覽標題規則「標題｜作者」
  const nativeShare = window.webkit?.messageHandlers?.tandemShare
  function openShareSheet(url: string, button: HTMLElement) {
    if (!item || !nativeShare) return
    const text = shareText(item.title, item.author)
    const r = button.getBoundingClientRect()
    nativeShare.postMessage({ text, url, x: r.x, y: r.y, w: r.width, h: r.height })
  }

  async function copyShare(url: string) {
    try {
      await navigator.clipboard.writeText(item ? `${shareText(item.title, item.author)}\n${url}` : url)
      toast('已複製')
    } catch {
      toast('無法複製，請手動選取網址')
    }
  }

  async function setS2T(v: boolean) {
    if (!item || !book) return
    item.settings = { ...item.settings, s2t: v }
    void shareLoad?.then(() => {
      if (share) void changeShare(null, 's2t')
    })
    await send('PUT', `/api/settings/${id}`, item.settings).catch(() => null)
    const tp = book.topPos()
    book.s2t = v ? await getS2T() : null
    const updated = await getJson<Mark[]>(marksUrl(id, v)).catch(() => cachedJson<Mark[]>(marksUrl(id, v)))
    if (updated) marks = book.marks = updated
    await openAt(ch, { ch, off: tp.off, at: 0 })
  }
  function setBi(m: 'both' | 'zh' | 'en') {
    prefs.bilingual = m
    savePrefs()
    requestAnimationFrame(() => {
      if (!book) return
      pins = book.paintMarks()
      placeTab(cue >= 0 ? book.cueRange(cue) : null)
    })
  }

  async function toggleOffline() {
    if (!item) return
    if (notice === deleting) return
    if (offline || notice === newer) {
      await removeItem(id)
      offline = false
      if (!clearing(id)) toast('已從手機移除')
      return
    }
    saving = 0
    try {
      await saveItem(id, (d, t) => (saving = Math.round((d / t) * 100)))
      notice = ''
      syncOffline()
      if (offline) toast('已存到手機，沒網路也能讀和聽')
    } catch (e) {
      const msg = (e as Error).message
      if ([newer, deleting, unavailable].includes(msg)) notice = msg
      else toast('存到手機失敗：' + msg)
    } finally {
      saving = -1
    }
  }

  // ---------- 前景／背景 ----------
  async function onVis() {
    if (!canSave(guest, viewing)) return
    if (document.visibilityState === 'hidden') {
      if (!book || loading || book.ch < 0) return
      if (nativeOwns(id)) { if (readMoved || moved) save(false); return }
      if (book && item && moved) {
        const p = currentPos()
        savePos(id, p, false)
        beacon(id, p)
        seenAt = Math.max(seenAt, p.at)
        moved = false
      }
      return
    }
    flush()
    if (nativeOwns(id) || playing || !book || !item) return
    // 回到前景：看別台裝置有沒有讀得更新
    // 比的是這個畫面自己看過的時間，不是手機裡的那份：同一個瀏覽器的另一個分頁也會寫手機裡那份
    const r = await getJson<Pos>(`/api/progress/${id}`).catch(() => null)
    if (nativeOwns(id)) return
    const l = localPos(id)
    const s = r?.at && (!l || r.at >= l.at) ? r : l
    if (s?.at && s.at > seenAt + 1000) {
      item.progress = s
      seenAt = s.at
      moved = false
      const c = item.audio && s.cue != null ? book.chapterOfCue(s.cue) : (s.ch ?? 0)
      await openAt(c, s)
      toast('跳到另一台裝置讀到的地方')
    } else if (cue >= 0) {
      const r = book.cueRange(cue)
      placeTab(r)
    }
  }

  const onOnline = () => (online = navigator.onLine)
  // 左右翻頁的版面：滑鼠滾輪上下滾，改成左右移動
  function onWheel(e: WheelEvent) {
    markUser()
    if (flow === 'y' || Math.abs(e.deltaX) > Math.abs(e.deltaY)) return
    e.preventDefault()
    if (flow === 'cols' || flow === 'page') {
      // 單欄、雙欄：滾一下翻一頁，不要停在兩頁中間
      // 觸控板一撥會連送很多下（含慣性），停頓過才算新的一下
      const now = Date.now()
      if (now - wheelAt > 250) wheelArmed = true
      wheelAt = now
      if (wheelArmed && Math.abs(e.deltaY) > 4) {
        wheelArmed = false
        page(e.deltaY > 0 ? 1 : -1)
      }
      return
    }
    host.scrollLeft += flow === 'vrl' ? -e.deltaY : e.deltaY
  }
  let wheelAt = 0
  let wheelArmed = true
  // 看內文卡本身的大小，不看視窗：收起／打開側欄或播放器、切全螢幕時視窗沒變，卡片卻變了，
  // 只看視窗的話雙欄的翻頁寬度會停在舊值，畫面就卡在兩頁中間，看起來像三欄
  // 單欄、雙欄：手指左右滑一下就翻一頁（原生的自由捲動會停在兩頁中間，所以關掉了）
  let touch0: { x: number; y: number; t: number } | null = null
  function onTouchStart(e: TouchEvent) {
    book?.stopAnim()
    touch0 = (flow === 'cols' || flow === 'page') && e.touches.length === 1 ? { x: e.touches[0].clientX, y: e.touches[0].clientY, t: Date.now() } : null
  }
  function onTouchEnd(e: TouchEvent) {
    if (!touch0) return
    const t = e.changedTouches[0]
    const dx = t.clientX - touch0.x
    const dy = t.clientY - touch0.y
    const quick = Date.now() - touch0.t < 800
    touch0 = null
    if (!quick || Math.abs(dx) < 45 || Math.abs(dx) < Math.abs(dy) * 1.5) return
    if (getSelection()?.isCollapsed === false || hadSel) return
    page(dx < 0 ? 1 : -1)
    markUser()
  }
  // 單欄翻頁：圖片晚到會讓整篇上下移，這頁就切到半行；回到這頁開頭那個字重新對齊
  function onImgLoad() {
    if (flow === 'page' && book && anchor >= 0) book.scrollToOff(anchor)
  }
  let resizeTimer = 0
  let lastSize = ''
  const sizeWatch = new ResizeObserver(() => {
    const size = `${host.clientWidth}x${host.clientHeight}`
    if (size === lastSize) return
    const first = !lastSize
    lastSize = size
    if (first) return
    // 這裡在畫面更新之前執行：雙欄先立刻對回同一頁，才不會閃一下三欄；完整重排等停下來再做
    if ((flow === 'cols' || flow === 'page') && book && anchor >= 0) book.scrollToOff(anchor)
    clearTimeout(resizeTimer)
    resizeTimer = window.setTimeout(relayout, 250)
  })
  onMount(() => {
    host.addEventListener('wheel', onWheel, { passive: false })
    sizeWatch.observe(host)
    document.addEventListener('visibilitychange', onVis)
    document.addEventListener('selectionchange', onSelChange)
    addEventListener('online', onOnline)
    addEventListener('offline', onOnline)
    const hide = () => { if (moved || readMoved) save(true) }
    const unsubscribe = subscribePlayer(playerChanged)
    addEventListener('pagehide', hide)
    if (native) addEventListener('tandem:offline', syncOffline)
    return () => {
      unsubscribe()
      removeEventListener('pagehide', hide)
      removeEventListener('tandem:offline', syncOffline)
    }
  })
  onDestroy(() => {
    clearTimeout(heldTimer)
    sizeWatch.disconnect()
    document.removeEventListener('visibilitychange', onVis)
    document.removeEventListener('selectionchange', onSelChange)
    removeEventListener('online', onOnline)
    removeEventListener('offline', onOnline)
    clearTimeout(scrollTimer)
    clearTimeout(subTimer)
    clearTimeout(goodTimer)
    if (book && item && (moved || readMoved)) save(true)
    book?.destroy()
  })

  function onKey(e: KeyboardEvent) {
    // 圖片開著時只操作檢視器，不讓按鍵傳到閱讀器
    if (imageView) {
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        closeImage()
      } else if (e.key === '+' || e.key === '=') {
        e.preventDefault()
        zoomImage(imageStep + 1)
      } else if (e.key === '-') {
        e.preventDefault()
        zoomImage(imageStep - 1)
      } else if (e.key === 'Tab') {
        // 焦點只在檢視器的按鈕之間轉
        e.preventDefault()
        const bs = [imageToggle, ...(imageZoom?.querySelectorAll('button') ?? [])].filter(Boolean) as HTMLElement[]
        const i = bs.indexOf(document.activeElement as HTMLElement)
        bs[(i + (e.shiftKey ? bs.length - 1 : 1)) % bs.length]?.focus()
      }
      return
    }
    // 訪客的唯讀備註框：焦點不在框裡（沒點進去）也要能用 Esc 收起
    if (guest && editing && e.key === 'Escape') {
      e.preventDefault()
      editing = null
      return
    }
    if ((e.target as HTMLElement).closest('input,textarea')) return
    if (!guest && e.key === ' ' && item?.audio) {
      e.preventDefault()
      toggle()
    } else if (!guest && e.key === 'ArrowRight' && e.shiftKey) jump(30)
    else if (!guest && e.key === 'ArrowLeft' && e.shiftKey) jump(-15)
    else if ((e.key === 'f' || e.key === 'F') && !e.metaKey && !e.ctrlKey) toggleFull()
    else if (e.key === 'Escape' && fake) toggleFull()
    // 左右鍵在每種版面都能翻頁；直排是由右往左翻，所以左鍵是下一頁
    else if (e.key === 'PageDown' || e.key === (flow === 'vrl' ? 'ArrowLeft' : 'ArrowRight') || (flow === 'page' && (e.key === 'ArrowDown' || e.key === ' '))) page(1)
    else if (e.key === 'PageUp' || e.key === (flow === 'vrl' ? 'ArrowRight' : 'ArrowLeft') || (flow === 'page' && e.key === 'ArrowUp')) page(-1)
    else return
    e.preventDefault() // 不然瀏覽器自己也會捲一次
    if (!native) markUser()
  }
</script>

<svelte:window onkeydown={onKey} />

<Unfull />

<div
  class="deckapp"
  class:wide
  class:fake
  data-bi={item?.bilingual ? prefs.bilingual : null}
  data-flow={flow}
  data-font={prefs.font}
  data-ncol={oneCol ? '1' : '2'}
  data-spacing={prefs.spacing === 'book' ? 'book' : 'set'}
  data-indent={prefs.indent}
  data-align={prefs.align}
  data-bookstyle={prefs.bookStyle ? 'on' : 'off'}
  data-vertical={prefs.vertical}
>
  <header class="spine" class:viewing>
    <div class="stripes" aria-hidden="true">
      {#each stripes(id) as c}<i style:background={c}></i>{/each}
    </div>
    <div class="row">
      {#if !guest}<button class="back" onclick={() => go('/')} aria-label="回書櫃"><Icon name="left" /></button>{/if}
      {#if item && !guest}<span class="no cond" title="第 {item.no} 本進書庫">{catNo(item.no)}</span>{/if}
      <button class="ttl" onclick={() => (sheet = sheet === 'toc' ? '' : 'toc')} aria-label="打開目錄">{item?.title ?? (err ? '打不開' : '載入中')}</button>
      <span class="side cond" title={`${side} 面＝${sideText}（過了一半翻到 B 面）`} aria-label={`${side} 面，${sideText}`}>{side} 面</span>
      <span class="tools">
        {#if !guest}<Refresh size={19} />{/if}
        <button onclick={toggleDeck} class:off={!prefs.controls} class:live={!prefs.controls && playing} aria-expanded={prefs.controls} aria-label="底部按鈕" title={prefs.controls ? '收起底部按鈕' : guest ? '顯示底部按鈕（翻頁、目錄）' : '顯示底部按鈕（播放、翻頁、目錄）'}><Icon name="tape" size={19} /></button>
        {#if wideScreen}
          <button onclick={toggleSidebar} class:off={!prefs.sidebar} aria-expanded={prefs.sidebar} aria-label="側欄" title={prefs.sidebar ? '收起側欄' : '顯示側欄'}><Icon name="side" size={19} /></button>
        {:else}
          <button onclick={() => (sheet = sheet ? '' : 'toc')} aria-expanded={!!sheet} aria-label="側欄" title={sheet ? '關閉側欄' : '打開側欄'}><Icon name="side" size={19} /></button>
        {/if}
        <button onclick={toggleFull} aria-pressed={full} aria-label={full ? '離開全螢幕' : '全螢幕'} title={full ? '離開全螢幕（F）' : '全螢幕（F）'}><Icon name={full ? 'min' : 'max'} size={19} /></button>
      </span>
    </div>
    {#if viewing}
      <div class="row preview">
        查看中
        <button disabled={!readyToRead || loading} onclick={returnToOriginal}>回到原本讀的地方</button>
        <button disabled={!readyToRead || loading} onclick={startReading}>從這裡讀</button>
      </div>
    {/if}
    <div class="row sub">
      <span class="by">{item?.author ? item.author + ' ／ ' : ''}{chTitle}</span>
      <span class="counter cond" title={`${remainText}（${byAudio ? '照聲音長度' : `照每分鐘約 ${perMin} 字估`}，已讀 ${Math.round(overall * 100)}%）`} aria-label={remainText}><i aria-hidden="true">{overall >= 0.999 ? '讀完' : '還要'}</i>
        {#each counter as d, k}{#if k === 2}<span class="colon" aria-hidden="true">:</span>{/if}<b>{d}</b>{/each}
      </span>
    </div>
  </header>

  <!-- 點擊綁在整張內文卡：雙欄中間的欄距、上下留白也要能點（點中間開邊欄、點兩側翻頁） -->
  <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions -->
  <main class="card" bind:this={host} onclick={onClick} onpointerdown={onPressDown} onscroll={onScroll} ontouchstart={onTouchStart} ontouchmove={markUser} ontouchend={onTouchEnd} aria-busy={loading}>
    {#if lowAlign && item?.audio}
      <p class="notice" data-ui>原文和聲音對不太起來（{Math.round((item.audio.alignRate ?? 0) * 100)}%），先用逐字稿顯示。可到「配對」換一本原文。</p>
    {/if}
    {#if err}
      <div class="notice err" data-ui role="alert">
        <p>打不開這本。{err}</p>
        <div class="erracts">
          {#if errKind === 'offline' || errKind === 'server'}<button onclick={() => location.reload()}>重試</button>{/if}
          {#if !guest}<button onclick={() => go('/')}>回書櫃</button>{/if}
          {#if !guest && errKind !== 'offline' && item?.audio}<button onclick={() => go('/pairs')}>到配對換一本原文</button>{/if}
        </div>
      </div>
    {/if}
    <div class="bkwrap" style:position="relative">
      <div bind:this={styleHost} hidden></div>
      <div class="bk" bind:this={root} onloadcapture={onImgLoad}></div>
      {#if tabY >= 0}
        <span class="nowtab" style:transform={`translateY(${tabY}px)`} style:height={`${Math.max(tabH, 20)}px`} aria-hidden="true"></span>
      {/if}
      {#each pins as p (p.mark.id)}
        <button class="pin cond" style:top={`${p.top}px`} onclick={() => (editing = { mark: p.mark, draft: null, text: p.mark.note ?? '' })} aria-label="看備註">註</button>
      {/each}
    </div>
    {#if item && !loading && flow === 'y'}
      <nav class="chend" data-ui>
        {#if ch > 0}<button onclick={() => gotoCh(ch - 1)}><Icon name="left" size={16} /> 上一章</button>{:else}<span></span>{/if}
        <span class="cond">{String(ch + 1).padStart(2, '0')} / {String(chCount).padStart(2, '0')}</span>
        {#if ch < chCount - 1}<button onclick={() => gotoCh(ch + 1)}>下一章 <Icon name="right" size={16} /></button>{:else}<span class="end">全書完</span>{/if}
      </nav>
    {/if}
  </main>

  {#if prefs.controls && !fake && (prefs.eink || flow !== 'y')}
    <div class="pager">
      {#if flow === 'vrl'}
        <button onclick={() => page(1)}><Icon name="left" size={18} /> 下一頁</button>
        <button onclick={() => page(-1)}>上一頁 <Icon name="right" size={18} /></button>
      {:else if flow === 'cols' || flow === 'page'}
        <button onclick={() => page(-1)}><Icon name="left" size={18} /> 上一頁</button>
        <button onclick={() => page(1)}>下一頁 <Icon name="right" size={18} /></button>
      {:else}
        <button onclick={() => page(-1)}><Icon name="up" size={18} /> 上一頁</button>
        <button onclick={() => page(1)}>下一頁 <Icon name="down" size={18} /></button>
      {/if}
    </div>
  {/if}

  {#if pending >= 0 && !sel && !held && !picked}
    <div class="float">
      <button onclick={() => playCue(pending)}><Icon name="play" size={14} /> 從這段開始唸</button>
      <button onclick={() => (pending = -1)} aria-label="關閉"><Icon name="close" size={16} /></button>
    </div>
  {:else if back && !sel && !held && !picked}
    <div class="float">
      <button class="goback" onclick={goBack}><Icon name="undo" size={16} /> {backIsReturn ? '回到剛跳去的地方' : '回到剛才'}{back.label ? `：${back.label}` : ''}</button>
      <button onclick={() => (back = null)} aria-label="關閉"><Icon name="close" size={16} /></button>
    </div>
  {:else if away && cue >= 0}
    <div class="float">
      <button onclick={backToNow}><Icon name="target" size={16} /> 回到正在唸的地方</button>
      <button onclick={playFromHere}><Icon name="play" size={14} /> 改從畫面這裡唸</button>
    </div>
  {/if}

  {#if !guest && (sel || held) && !editing}
    <!-- 按下只負責延長留住的選取，不是互動元件 -->
    <!-- svelte-ignore a11y_no_static_element_interactions -->
    <div class="float tool" onpointerdown={holdSel} onmousedown={holdSel}>
      <button onclick={() => addMark(false)}><Icon name="line" size={16} /> 畫線</button>
      <button onclick={() => addMark(true)}><Icon name="note" size={16} /> 寫備註</button>
    </div>
  {:else if !guest && picked && !editing}
    <div class="float tool">
      <button onclick={() => (editing = { mark: picked, draft: null, text: picked!.note ?? '' })}><Icon name="note" size={16} /> {picked.note ? '改備註' : '寫備註'}</button>
      <button onclick={() => eraseMark(picked!)}><Icon name="trash" size={16} /> 擦掉畫線</button>
      <button onclick={() => (picked = null)} aria-label="關閉"><Icon name="close" size={16} /></button>
    </div>
  {/if}

  <!-- 底部按鈕收起時：一條進度線＋一行小字，不能點，只負責讓你知道讀到哪 -->
  {#if (!prefs.controls || fake) && item}
    <div class="foot" aria-label="進度">
      <i class="bar"><b style:width={`${Math.round(overall * 1000) / 10}%`}></b></i>
      <span class="cond">
        {#if item.audio && mine}{fmtTime(time)}／{fmtTime(duration)}{:else if chCount > 1}第 {ch + 1}／{chCount} 章{:else}&nbsp;{/if}
      </span>
      <span class="cond">{Math.round(overall * 100)}%</span>
    </div>
  {/if}
  <footer class="deck" hidden={!prefs.controls || fake || (!!err && !item)}>
    {#if item?.audio || item?.kind === 'audio'}
      <div class="window">
        <span class="lbl">{#if scrubbing}拉到 {fmtTime(scrubVal)}／{fmtTime(audioDur)}{:else}{side} 面 · {sideText}{#if item?.kind === 'epub'} · {ch + 1}／{chCount}{/if}{/if}</span>
        <Reels frac={scrubbing && audioDur ? scrubVal / audioDur : overall} spinning={playing} />
        {#if audioDur}
          <input
            class="scrub" disabled={viewing}
            type="range"
            min="0"
            max={audioDur}
            step="1"
            value={tapePos}
            aria-label="播放位置"
            aria-valuetext={`${fmtTime(tapePos)}，共 ${fmtTime(audioDur)}`}
            oninput={(e) => {
              scrubbing = true
              scrubVal = +e.currentTarget.value
            }}
            onchange={(e) => seekTo(+e.currentTarget.value)}
            onblur={() => (scrubbing = false)}
          />
        {/if}
      </div>
    {/if}
    {#if item?.audio}
      <div class="time cond">
        <b>{fmtTime(time)}</b>
        <span class="state" data-state={stateKey}>{stateName}</span>
        <span>{fmtTime(duration)}</span>
      </div>
    {/if}
    <!-- 沒聲音的書只留一排：內文才是主角，章節與進度擠進中間那顆 -->
    <div class="keys" class:slim={!item?.audio}>
      {#if item?.audio}
        <button disabled={viewing} onclick={() => jump(-15)} aria-label="倒轉 15 秒"><Icon name="back" size={18} /><span class="cond">15</span></button>
        <button class="play" onclick={toggle} aria-label={playing ? '暫停' : '播放'}>
          <Icon name={playing ? 'pause' : 'play'} size={20} /><span>{playing ? '暫停' : '播放'}</span>
        </button>
        <button disabled={viewing} onclick={() => jump(30)} aria-label="快轉 30 秒"><span class="cond">30</span><Icon name="fwd" size={18} /></button>
      {:else}
        {#if chCount > 1}<button class="ico" onclick={() => gotoCh(ch - 1)} disabled={ch === 0} aria-label="上一章"><Icon name="left" size={20} /></button>{/if}
        <button class="mid" onclick={() => (sheet = sheet === 'toc' ? '' : 'toc')} aria-label="目錄">
          <Icon name="list" size={18} /><span>目錄</span>
          <span class="where cond">{#if chCount > 1}{ch + 1}／{chCount} · {/if}{Math.round(overall * 100)}%</span>
        </button>
        {#if chCount > 1}<button class="ico" onclick={() => gotoCh(ch + 1)} disabled={ch >= chCount - 1} aria-label="下一章"><Icon name="right" size={20} /></button>{/if}
      {/if}
    </div>
  </footer>

  {#if sheet && !wide}
    <button class="scrim" onclick={() => (sheet = '')} aria-label="關閉側欄"></button>
  {/if}
  {#if sheet || wide}
    <aside class="sheet" class:open={!!sheet} aria-label="目錄、畫線與顯示">
      <div class="tabs">
        <button class:on={sheet === 'toc' || (wide && !sheet)} onclick={() => (sheet = 'toc')}>目錄</button>
        {#if !guest || guestMarks}<button class:on={sheet === 'marks'} onclick={() => (sheet = 'marks')}>畫線 <span class="cond">{marks.length}</span></button>{/if}
        <button class:on={sheet === 'view'} onclick={() => (sheet = 'view')}>顯示</button>
        {#if !wide}<button class="x" onclick={() => (sheet = '')} aria-label="關閉"><Icon name="close" size={18} /></button>{/if}
      </div>
      <div class="sbody">
        {#if sheet === 'marks'}
          {#if !marks.length}
            <p class="empty">{guest ? '這篇沒有分享的畫線。' : '還沒有畫線。選一段字，按「畫線」或「寫備註」。'}</p>
          {/if}
          {#each [...marks].sort((a, b) => a.ch - b.ch || a.start - b.start) as m (m.id)}
            <button class="mk" onclick={() => gotoMark(m)}>
              <span class="where">{m.ch < 0 ? '找不到原位' : item?.chapters?.[m.ch]?.title || `第 ${m.ch + 1} 段`}</span>
              <span class="q"><span>{m.quote}</span></span>
              {#if m.note}<span class="n">{m.note}</span>{/if}
            </button>
          {/each}
        {:else if sheet === 'view'}
          {#if item?.bilingual}
            <div class="opt">
              <span>中英對照</span>
              <div class="seg">
                {#each [['both', '對照'], ['zh', '只中文'], ['en', '只英文']] as [k, label]}
                  <button class:on={prefs.bilingual === k} onclick={() => setBi(k as 'both')}>{label}</button>
                {/each}
              </div>
            </div>
          {/if}
          {#if !guest && item && (item.lang === 'zh' || item.lang === 'bi')}
            <label class="opt">
              <span>簡體轉成繁體顯示<small>{simplified ? '這本是簡體' : '只在偵測到簡體時轉'}</small></span>
              <input type="checkbox" disabled={shareBusy} checked={item.settings.s2t ?? (prefs.s2t && simplified)} onchange={(e) => setS2T(e.currentTarget.checked)} />
            </label>
          {/if}
          {#if item && !guest}
            <div class="opt">
              <span>存到手機<small>{offline ? '沒網路也能讀' : item.audio ? '連同有聲書一起存' : '存整本書'}</small></span>
              <button class="btn" onclick={toggleOffline} disabled={saving >= 0 || downloading !== null}>
                {#if saving >= 0}<span class="cond">{saving}%</span>{:else if downloading !== null}下載中 <span class="cond">{Math.round(downloading * 100)}%</span>{:else if offline || notice === newer}<Icon name="trash" size={16} /> 移除{:else}<Icon name="save" size={16} /> 存下來{/if}
              </button>
            </div>
          {/if}
          {#if !guest && (item?.realKind === 'md' || item?.realKind === 'epub') && canShare}
            <label class="opt">
              <span>分享<small>拿到網址的人都能閱讀</small></span>
              <input type="checkbox" disabled={shareBusy} checked={!!share} onchange={(e) => changeShare(e.currentTarget, 'enabled')} />
            </label>
            {#if share}
              <div class="opt">
                <label>帶劃線 <input type="checkbox" disabled={shareBusy} checked={share.marks} onchange={(e) => changeShare(e.currentTarget, 'marks')} /></label>
                <label>帶備註 <input type="checkbox" disabled={shareBusy || !share.marks} checked={share.marks && share.notes} onchange={(e) => changeShare(e.currentTarget, 'notes')} /></label>
              </div>
              {@const url = share.url}
              <div class="opt share-url">
                <small>{url}</small>
                <button class="btn" disabled={shareBusy} onclick={() => copyShare(url)}>複製網址</button>
                {#if nativeShare}<button class="btn" disabled={shareBusy} onclick={(e) => openShareSheet(url, e.currentTarget)}>分享…</button>{/if}
              </div>
            {/if}
          {/if}
          <ViewPanel {canColumns} zh={bookVertical || item?.lang === 'zh' || item?.lang === 'bi'} onlayout={relayout} />
        {:else}
          {#if item?.published}
            <p class="pubd cond">{pubText(item.published)}</p>
          {/if}
          <ol class="toc" bind:this={toc}>
            {#each item && (item.kind === 'epub' || item.kind === 'md') ? item.chapters : [{ title: item?.title ?? '', chars: 0, subs: undefined }] as c, i}
              {#if c.title || c.chars > 200}
                <li>
                  <button data-ch={i} class:on={i === ch} onclick={() => (rememberJump(), gotoCh(i))}>
                    <span class="cond">{String(i + 1).padStart(2, '0')}</span>{c.title || `第 ${i + 1} 段`}
                  </button>
                  {#if c.subs?.length}
                    <ol class="subs">
                      {#each c.subs as sub, j}
                        <li><button class:on={i === ch && j === curSub} onclick={() => { if (!wide) sheet = ''; return jumpToAnchor(i, sub.id) }}>{sub.title}</button></li>
                      {/each}
                    </ol>
                  {/if}
                </li>
              {/if}
            {/each}
          </ol>
        {/if}
      </div>
    </aside>
  {/if}

  {#if editing && guest}
    <!-- 訪客的備註只能看：沒有輸入框、不能存或擦掉；Esc 或關閉鈕收起 -->
    <div class="editor" role="dialog" aria-label="備註" tabindex="-1"
      onkeydown={(e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); editing = null } }}>
      <blockquote><span>{editing.mark?.quote}</span></blockquote>
      <p class="note-view">{editing.text}</p>
      <div class="erow">
        <span></span>
        <button onclick={() => (editing = null)}>關閉</button>
      </div>
    </div>
  {:else if editing}
    <!-- Esc 取消、⌘／Ctrl＋Enter 存：打字時全域按鍵不處理，所以在這裡接 -->
    <div class="editor" role="dialog" aria-label="備註" tabindex="-1"
      onkeydown={(e) => {
        if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); editing = null }
        else if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); saveNote() }
      }}>
      <blockquote><span>{editing.mark?.quote ?? editing.draft?.quote}</span></blockquote>
      <!-- svelte-ignore a11y_autofocus -->
      <textarea bind:value={editing.text} rows="4" placeholder="寫下你的想法" autofocus></textarea>
      <div class="erow">
        {#if editing.mark}<button onclick={() => eraseMark(editing!.mark!)}><Icon name="trash" size={16} /> 擦掉</button>{/if}
        <span></span>
        <button onclick={() => (editing = null)}>取消</button>
        <button class="primary" onclick={saveNote}>存備註</button>
      </div>
    </div>
  {/if}
</div>

{#if imageView}
  <!-- 點圖片以外的暗處關閉；鍵盤用 Esc 或關閉鈕，所以這裡不另設按鍵處理 -->
  <!-- svelte-ignore a11y_click_events_have_key_events -->
  <div class="image-view" class:natural={imageStep !== 0} role="dialog" aria-modal="true" aria-label={imageView.alt} tabindex="-1"
    onclick={(e) => { if (e.target === e.currentTarget || (e.target as Element).classList.contains('image-stage')) closeImage() }}>
    <div class="image-stage">
      <button class="image-toggle" bind:this={imageToggle} onclick={() => zoomImage(imageStep === 0 ? 3 : 0)} aria-label={imageView.alt} aria-pressed={imageStep !== 0}>
        <img src={imageView.src} alt={imageView.alt} style:width={imageStep !== 0 ? `${Math.round(imageBaseW * ZOOM_STEP ** imageStep)}px` : null} />
      </button>
    </div>
    <div class="image-tools" bind:this={imageZoom}>
      <button onclick={() => zoomImage(imageStep - 1)} disabled={imageStep <= ZOOM_MIN} aria-label="縮小"><Icon name="zoom-out" /></button>
      <span aria-live="polite">{imageStep === 0 ? '整張看' : imageStep > 0 ? '放大看' : '縮小看'}</span>
      <button onclick={() => zoomImage(imageStep + 1)} disabled={imageStep >= ZOOM_MAX} aria-label="放大"><Icon name="zoom-in" /></button>
      <button bind:this={imageClose} onclick={closeImage} aria-label="關閉"><Icon name="close" /></button>
    </div>
  </div>
{/if}

<style>
  .image-view {
    position: fixed;
    inset: 0;
    z-index: 1000;
    overflow: auto;
    overscroll-behavior: contain;
    /* 磁帶的深褐，幾乎不透：底下的內文透出來會跟圖搶 */
    background: rgba(42, 28, 21, .96);
  }
  .image-stage {
    position: relative;
    display: grid;
    place-items: center;
    min-width: 100%;
    min-height: 100%;
    width: max-content;
    padding: 12px;
    box-sizing: border-box;
  }
  .image-toggle {
    display: block;
    padding: 0;
    border: 0;
    background: transparent;
    cursor: zoom-in;
  }
  .image-toggle img {
    display: block;
    max-width: calc(100vw - 24px);
    max-height: calc(100dvh - 24px);
    object-fit: contain;
  }
  .natural .image-toggle { cursor: zoom-out; }
  .natural .image-toggle img { max-width: none; max-height: none; }
  .image-tools {
    position: fixed;
    top: max(12px, var(--safe-t));
    right: max(12px, var(--safe-r));
    display: flex;
    align-items: center;
    border: 1.5px solid var(--tape-line);
    background: var(--tape);
    /* 磁帶上的字一律用 --tape-ink；--card 在夜間／墨色主題跟磁帶幾乎同色，字會看不見 */
    color: var(--tape-ink);
  }
  /* 手機：工具列放下面，單手拇指搆得到 */
  @media (max-width: 600px) {
    .image-tools {
      top: auto;
      bottom: max(12px, var(--safe-b));
      right: 50%;
      transform: translateX(50%);
    }
  }
  .image-tools button {
    display: grid;
    place-items: center;
    width: 44px;
    height: 44px;
    padding: 0;
    border: 0;
    background: transparent;
    color: inherit;
  }
  .image-tools button:disabled { opacity: .3; }
  .image-tools button:last-child { border-left: 1.5px solid var(--tape-line); }
  .image-tools span {
    min-width: 4.5em;
    font-size: 15px;
    font-weight: 700;
    letter-spacing: .06em;
    text-align: center;
  }
  :global(:root[data-eink='true']) .image-view { background: #fff; }
  :global(:root[data-eink='true']) .image-view :global(*) { transition: none; animation: none; }

  .deckapp {
    height: 100dvh;
    /* 手機橫拿時，左右避開瀏海與圓角 */
    padding-left: var(--safe-l);
    padding-right: var(--safe-r);
    display: grid;
    grid-template-rows: auto minmax(0, 1fr) auto auto;
    grid-template-columns: minmax(0, 1fr);
    background: var(--tape);
    overflow: hidden;
  }
  .deckapp.wide {
    grid-template-columns: minmax(0, 1fr) 340px;
  }
  .deckapp.fake {
    padding-top: var(--safe-t);
  }
  .preview { justify-content: center; flex-wrap: wrap; font-size: 14px; }
  .preview button { min-height: 44px; padding: 8px 12px; border: 1px solid var(--tape-line); }
  .deckapp.fake .spine:not(.viewing) {
    display: none;
  }
  .spine,
  .card,
  .deck,
  .pager {
    grid-column: 1;
  }
  .spine {
    grid-row: 1;
  }
  .card {
    grid-row: 2;
  }
  .pager {
    grid-row: 3;
  }
  .deck,
  .foot {
    grid-row: 4;
  }
  .foot {
    grid-column: 1;
    position: relative;
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 12px;
    padding: 7px 18px max(6px, var(--safe-b));
    font-size: 13px;
    font-weight: 500;
    color: var(--tape-dim);
  }
  .foot .bar {
    position: absolute;
    left: 8px;
    right: 8px;
    top: 0;
    height: 2px;
    background: var(--tape-line);
  }
  .foot .bar b {
    display: block;
    height: 100%;
    background: var(--red-key);
  }
  :global(:root[data-eink='true']) .foot .bar b {
    background: #fff;
  }
  .spine {
    position: relative;
    padding: calc(var(--safe-t) + 14px) 16px 10px;
    color: #fff;
  }
  .stripes {
    position: absolute;
    left: 0;
    right: 0;
    top: calc(var(--safe-t));
    height: 6px;
    display: flex;
  }
  .stripes i {
    flex: 1;
  }
  .row {
    display: flex;
    align-items: center;
    gap: 10px;
    max-width: 760px;
    margin: 0 auto;
  }
  .sub {
    margin-top: 6px;
  }
  .back {
    width: 44px;
    height: 44px;
    margin: -6px 0 -6px -14px;
    display: grid;
    place-items: center;
    color: var(--tape-ink);
  }
  .no {
    font-weight: 700;
    font-size: 15px;
    color: var(--tape-ink);
  }
  :global(:root[data-eink='true']) .no {
    color: #fff;
  }
  /* 手機把位置讓給書名；書號在書櫃看得到 */
  @media (max-width: 480px) {
    .no {
      display: none;
    }
  }
  .ttl {
    flex: 1;
    min-width: 0;
    min-height: 44px;
    text-align: left;
    font-weight: 700;
    font-size: 17px;
    margin: -10px 0;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .tools {
    display: flex;
    color: var(--tape-dim);
    margin: -6px -10px -6px 0;
  }
  .tools button {
    position: relative;
    width: 44px;
    height: 44px;
    display: grid;
    place-items: center;
    color: var(--tape-dim);
  }
  .tools button[aria-pressed='true'],
  .tools button.off {
    color: var(--tape-ink);
    border-bottom: 2.5px solid currentColor;
  }
  /* 播放器收起來時還在播：鍵上亮一顆紅點，畫面上才看得到「正在播」 */
  .tools button.live::after {
    content: '';
    position: absolute;
    top: 9px;
    right: 8px;
    width: 7px;
    height: 7px;
    border-radius: 50%;
    background: var(--red);
  }
  .deck[hidden] {
    display: none;
  }
  .side {
    font-weight: 700;
    font-size: 14px;
    border: 1.5px solid #fff;
    padding: 1px 7px;
  }
  .by {
    flex: 1;
    min-width: 0;
    font-size: 12px;
    color: var(--tape-dim);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .counter {
    display: flex;
    align-items: center;
    gap: 2px;
  }
  .counter .colon {
    font-weight: 700;
    color: var(--tape-ink);
    margin: 0 1px;
  }
  .counter i {
    font-style: normal;
    font-size: 12px;
    color: var(--tape-dim);
    margin-right: 4px;
  }
  .counter b {
    font-weight: 700;
    font-size: 16px;
    background: #fff;
    color: var(--tape);
    width: 15px;
    text-align: center;
    line-height: 1.25;
  }

  .card {
    background: var(--card);
    margin: 0 8px;
    padding: 22px var(--pad) 40px;
    overflow-y: auto;
    overscroll-behavior: contain;
    -webkit-overflow-scrolling: touch;
    position: relative;
  }
  .card > * {
    max-width: var(--measure);
    margin-left: auto;
    margin-right: auto;
  }
  .notice {
    font-size: 14px;
    color: var(--ink-2);
    border: 1.5px solid var(--rule);
    padding: 8px 10px;
  }
  .bk {
    font-size: var(--fs);
    line-height: var(--lh);
    color: var(--ink);
    overflow-wrap: anywhere;
  }
  .bk :global(p) {
    margin: 0 0 0.85em;
  }
  .bk :global(img),
  .bk :global(svg),
  .bk :global(video) {
    max-width: 100%;
    height: auto;
  }
  .bk :global(h1),
  .bk :global(h2),
  .bk :global(h3) {
    line-height: 1.35;
    text-wrap: balance;
    margin: 1.4em 0 0.6em;
  }
  .bk :global(table) {
    border-collapse: collapse;
    max-width: 100%;
    display: block;
    overflow-x: auto;
  }
  .bk :global(pre) {
    white-space: pre-wrap;
  }
  .bk :global(blockquote) {
    margin: 1em 0;
    padding-left: 1em;
    border-left: 1px solid var(--rule);
    color: var(--ink-2);
  }
  /* 中英對照：英文段縮小變灰，讓中文為主 */
  .deckapp[data-bi='both'] .bk :global(.src) {
    color: var(--ink-3);
    font-size: 0.86em;
    line-height: 1.7;
    margin-bottom: 0.3em;
  }
  .deckapp[data-bi='zh'] .bk :global(.src) {
    display: none;
  }
  .deckapp[data-bi='en'] .bk :global(.tgt) {
    display: none;
  }
  :global(::highlight(search)) { background-color: #ffd75a; color: #241b10; }
  :global(::highlight(now)) {
    background-color: var(--now-bg);
  }
  :global(::highlight(mark)) {
    background-color: var(--mark-bg);
  }
  :global(::highlight(note)) {
    text-decoration: underline 2px var(--blue);
    text-underline-offset: 0.3em;
  }
  :global(:root[data-eink='true'] ::highlight(now)) {
    text-decoration: underline 3px #000;
    text-underline-offset: 0.25em;
  }
  :global(:root[data-eink='true'] ::highlight(mark)) {
    text-decoration: underline 1.5px dashed #000;
    text-underline-offset: 0.3em;
  }
  /* 正在唸的那段：左邊一條橘紅標籤，逐段跳格，略微超過再回正 */
  .nowtab {
    position: absolute;
    left: -14px;
    top: 0;
    width: 4px;
    background: var(--red);
    transition:
      transform 0.36s var(--jump),
      height 0.2s ease-out;
    pointer-events: none;
  }
  :global(:root[data-eink='true']) .nowtab {
    width: 6px;
    background: #000;
  }
  .pin {
    position: absolute;
    right: -18px;
    font-size: 12px;
    font-weight: 700;
    color: var(--card);
    background: var(--blue);
    padding: 3px 5px;
    line-height: 1.2;
  }
  /* 看起來小，手指點的範圍放大；右邊只多 4 點，伸出卡片右緣會讓整頁能左右滑 */
  .pin::after {
    content: '';
    position: absolute;
    inset: -12px -4px -12px -18px;
  }
  .chend {
    display: flex;
    justify-content: space-between;
    align-items: center;
    margin-top: 32px;
    padding-top: 14px;
    border-top: 1.5px solid var(--rule);
    color: var(--ink-2);
    font-size: 15px;
  }
  .chend button {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    color: var(--blue);
    min-height: 44px;
    padding: 8px 0;
  }
  .chend .cond {
    font-weight: 700;
  }
  .chend .end {
    color: var(--ink-3);
  }

  .pager {
    display: flex;
    margin: 0 8px;
    border-top: 1.5px solid var(--rule);
    background: var(--card);
  }
  .pager button {
    flex: 1;
    height: 44px;
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    font-size: 16px;
    font-weight: 700;
    color: var(--ink);
  }
  .pager button + button {
    border-left: 1.5px solid var(--rule);
  }
  :global(:root[data-eink='true']) .pager {
    border-top: 2px solid #000;
  }

  .float {
    position: fixed;
    left: 50%;
    transform: translateX(-50%);
    bottom: calc(184px + var(--safe-b));
    display: flex;
    gap: 2px;
    z-index: 20;
  }
  .wide .float {
    left: calc((100% - 340px) / 2);
  }
  /* 浮動提示片不要蓋住下面的翻頁鍵；播放器收起來時往下放 */
  .deckapp:has(.pager) .float {
    bottom: calc(184px + 50px + var(--safe-b));
  }
  /* 沒聲音的書底部只有一排，浮動提示片跟著往下 */
  .deckapp:has(.deck .slim) .float {
    bottom: calc(84px + var(--safe-b));
  }
  .deckapp:has(.deck .slim):has(.pager) .float {
    bottom: calc(134px + var(--safe-b));
  }
  /* 底部按鈕收起來時，只剩進度那一行 */
  .deckapp:has(.deck[hidden]) .float {
    bottom: calc(44px + var(--safe-b));
  }
  .float button {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    background: var(--tape);
    color: #fff;
    font-size: 14px;
    min-height: 44px;
    padding: 9px 13px;
    border: 1.5px solid var(--tape-line);
  }
  .float .goback {
    white-space: nowrap;
    max-width: calc(100vw - 90px);
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .float.tool button:first-child {
    border-color: var(--yellow);
  }

  .deck {
    padding: 14px 16px calc(var(--safe-b) + 14px);
    color: #fff;
  }
  .deck > * {
    max-width: 560px;
    margin-left: auto;
    margin-right: auto;
  }
  .window {
    height: 58px;
    border: 1.5px solid var(--tape-line);
    position: relative;
  }
  /* 拉磁帶：整條磁帶都是觸控範圍（58px 高），看得到的只有一根白色播放線 */
  .scrub {
    -webkit-appearance: none;
    appearance: none;
    position: absolute;
    left: 62px;
    right: 62px;
    top: 0;
    height: 100%;
    margin: 0;
    background: none;
    z-index: 2;
    cursor: pointer;
    touch-action: none;
  }
  .scrub::-webkit-slider-runnable-track {
    height: 100%;
    background: none;
  }
  .scrub::-moz-range-track {
    height: 100%;
    background: none;
  }
  .scrub::-webkit-slider-thumb {
    -webkit-appearance: none;
    appearance: none;
    width: 28px;
    height: 100%;
    border: 0;
    border-radius: 0;
    background: linear-gradient(to right, transparent 12.5px, var(--tape-ink) 12.5px, var(--tape-ink) 15.5px, transparent 15.5px) center / 100% 26px no-repeat;
  }
  .scrub::-moz-range-thumb {
    width: 28px;
    height: 100%;
    border: 0;
    border-radius: 0;
    background: linear-gradient(to right, transparent 12.5px, var(--tape-ink) 12.5px, var(--tape-ink) 15.5px, transparent 15.5px) center / 100% 26px no-repeat;
  }
  .scrub:focus-visible {
    outline: 2px solid var(--tape-ink);
    outline-offset: -2px;
  }
  :global(:root[data-eink='true']) .scrub::-webkit-slider-thumb {
    background: linear-gradient(to right, transparent 11px, #fff 11px, #fff 17px, transparent 17px) center / 100% 30px no-repeat;
  }
  .lbl {
    font-size: 13px;
    letter-spacing: 0.06em;
    color: var(--tape-dim);
    position: absolute;
    left: 0;
    right: 0;
    text-align: center;
    top: 5px;
    z-index: 1;
  }
  .time {
    display: flex;
    justify-content: space-between;
    align-items: baseline;
    font-weight: 500;
    font-size: 15px;
    margin: 10px auto 8px;
    padding: 0 2px;
    color: var(--tape-dim);
  }
  .time b {
    color: #fff;
    font-weight: 700;
  }
  .state {
    font-family: var(--sans);
    font-size: 13px;
    letter-spacing: 0.04em;
    display: inline-flex;
    align-items: center;
    gap: 6px;
  }
  /* 狀態不只靠顏色：每種狀態一個不同形狀的小記號，不像任何按鈕；電子紙下照樣看得到 */
  .state::before {
    content: '';
    width: 9px;
    height: 9px;
    flex: none;
    border-radius: 50%;
    border: 1.5px solid currentColor;
  }
  /* 播放中：兩個實心小捲盤 */
  .state[data-state='playing']::before {
    width: 6px;
    height: 6px;
    background: currentColor;
    box-shadow: 9px 0 0 currentColor;
    margin-right: 9px;
  }
  /* 暫停：空心捲盤中間一點 */
  .state[data-state='paused']::before {
    background: radial-gradient(currentColor 0 1.5px, transparent 2px);
  }
  /* 背景暫停：半圓 */
  .state[data-state='holding']::before {
    background: linear-gradient(90deg, currentColor 50%, transparent 50%);
  }
  .state[data-state='loading']::before,
  .state[data-state='saving']::before {
    border-style: dashed;
  }
  /* 離線、沒網路：方框（加斜線＝沒網路） */
  .state[data-state='offline']::before,
  .state[data-state='nonet']::before {
    border-radius: 0;
  }
  .state[data-state='nonet']::before {
    background: linear-gradient(135deg, transparent 44%, currentColor 44% 56%, transparent 56%);
  }
  /* 讀不到：實心菱形 */
  .state[data-state='error']::before {
    border-radius: 0;
    transform: rotate(45deg) scale(0.85);
    background: currentColor;
  }
  .erracts {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    margin-top: 8px;
  }
  .erracts button {
    min-height: 44px;
    padding: 0 14px;
    border: 1.5px solid var(--ink);
    font-size: 14px;
  }
  .notice.err p {
    margin: 0;
  }
  .keys {
    display: flex;
    gap: 8px;
  }
  .keys button {
    flex: 1;
    height: 44px;
    border: 1.5px solid var(--tape-line);
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    font-weight: 700;
    font-size: 15px;
    color: #fff;
  }
  .keys .cond {
    font-size: 17px;
  }
  .deck:has(.slim) {
    padding-top: 8px;
    padding-bottom: calc(var(--safe-b) + 8px);
  }
  .keys .ico {
    flex: 0 0 64px;
  }
  .keys .where {
    font-size: 15px;
    font-weight: 500;
    color: var(--tape-dim);
    margin-left: 4px;
  }
  .keys .play {
    background: var(--red-key);
    border-color: var(--red-key);
    flex: 1.6;
  }
  .keys .play:active {
    transform: translateY(1px);
  }
  :global(:root[data-eink='true']) .keys .play {
    background: #fff;
    color: #000;
    border-color: #fff;
  }

  .sheet {
    position: fixed;
    left: 0;
    right: 0;
    bottom: 0;
    max-height: 72dvh;
    background: var(--card);
    z-index: 30;
    display: flex;
    flex-direction: column;
    border-top: 6px solid var(--blue);
    padding-bottom: var(--safe-b);
  }
  /* 沒固定在旁邊的時候（手機、或寬螢幕收起側欄後）從右邊滑出來 */
  .sheet:not(.wide .sheet) {
    top: 0;
    left: auto;
    width: min(88vw, 360px);
    max-height: none;
    border-top: 0;
    border-left: 6px solid var(--blue);
    padding-top: var(--safe-t);
  }
  .scrim {
    position: fixed;
    inset: 0;
    z-index: 29;
    background: rgb(0 0 0 / 0.4);
  }
  :global(:root[data-eink='true']) .scrim {
    background: transparent;
  }
  .wide .sheet {
    position: static;
    grid-column: 2;
    grid-row: 1 / -1;
    max-height: none;
    border-top: 0;
    border-left: 6px solid var(--blue);
    padding-top: var(--safe-t);
  }
  .tabs {
    display: flex;
    border-bottom: 1.5px solid var(--rule);
  }
  .tabs button {
    padding: 13px 14px 11px;
    font-weight: 700;
    font-size: 15px;
    color: var(--ink-3);
    border-bottom: 3px solid transparent;
  }
  .tabs .on {
    color: var(--ink);
    border-bottom-color: var(--blue);
  }
  .tabs .x {
    margin-left: auto;
    padding: 12px 16px;
  }
  .sbody {
    overflow-y: auto;
    padding: 6px 0 20px;
  }
  .toc {
    list-style: none;
    margin: 0;
    padding: 0;
  }
  .pubd {
    margin: 6px 18px 4px;
    font-size: 13px;
    opacity: 0.7;
  }
  .toc button {
    display: flex;
    gap: 12px;
    width: 100%;
    text-align: left;
    align-items: center;
    min-height: 44px;
    padding: 10px 18px;
    font-size: 15px;
    line-height: 1.45;
  }
  .toc .subs {
    list-style: none;
    margin: 0;
    padding: 0 0 0 18px;
  }
  .toc .subs button {
    font-size: 13px;
    color: var(--ink-2);
  }
  .toc .cond {
    color: var(--blue);
    font-weight: 700;
    min-width: 1.6em;
  }
  .toc .on {
    background: var(--now-bg);
    font-weight: 700;
  }
  .toc .subs .on {
    background: none;
    font-weight: 700;
    /* 「現在在這裡」用紅色，跟章節的「正在讀」同一個意思；藍色留給備註與章號 */
    box-shadow: inset 3px 0 0 var(--red);
  }
  .mk {
    display: block;
    width: 100%;
    text-align: left;
    padding: 12px 18px;
    border-bottom: 1px solid var(--rule);
  }
  .mk .where {
    display: block;
    font-size: 12px;
    font-weight: 700;
    color: var(--blue);
  }
  .mk .q {
    display: block;
    font-size: 15px;
    line-height: 1.6;
  }
  /* 螢光筆：每一行字的下半截各塗一段（塗在整塊上只會塗到最後一兩行） */
  .mk .q > span {
    background: linear-gradient(transparent 62%, var(--mark-bg) 62%);
    -webkit-box-decoration-break: clone;
    box-decoration-break: clone;
  }
  .mk .n {
    display: block;
    margin-top: 4px;
    font-size: 14px;
    color: var(--blue);
  }
  .empty {
    padding: 16px 18px;
    color: var(--ink-2);
    font-size: 15px;
  }
  .opt {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    padding: 14px 18px;
    border-bottom: 1px solid var(--rule);
    font-size: 15px;
  }
  .share-url {
    flex-wrap: wrap;
    overflow-wrap: anywhere;
    user-select: text;
  }
  .opt small {
    display: block;
    font-size: 12px;
    color: var(--ink-3);
  }
  .seg {
    display: flex;
    align-items: center;
    border: 1.5px solid var(--ink);
  }
  .seg button {
    min-height: 44px;
    padding: 6px 12px;
    font-size: 14px;
  }
  .seg button.on {
    background: var(--ink);
    color: var(--card);
  }
  .btn {
    display: inline-flex;
    gap: 6px;
    align-items: center;
    border: 1.5px solid var(--ink);
    min-height: 44px;
    padding: 7px 12px;
    font-size: 14px;
  }
  .editor {
    position: fixed;
    left: 0;
    right: 0;
    bottom: 0;
    z-index: 40;
    background: var(--card);
    border-top: 6px solid var(--blue);
    padding: 16px 16px calc(16px + var(--safe-b));
  }
  .editor > * {
    max-width: 640px;
    margin-left: auto;
    margin-right: auto;
  }
  .editor blockquote {
    margin-top: 0;
    margin-bottom: 10px;
    font-size: 14px;
    color: var(--ink-2);
    max-height: 5.6em;
    overflow: hidden;
  }
  /* 螢光筆塗在每一行字上（塗在整塊上只會塗到最後一行），同邊欄畫線清單 */
  .editor blockquote > span {
    background: linear-gradient(transparent 62%, var(--mark-bg) 62%);
    -webkit-box-decoration-break: clone;
    box-decoration-break: clone;
  }
  .editor textarea {
    display: block;
    width: 100%;
    border: 1.5px solid var(--ink);
    padding: 10px;
    font-size: 16px;
    line-height: 1.6;
    resize: vertical;
  }
  .note-view {
    margin: 0;
    font-size: 16px;
    line-height: 1.6;
    white-space: pre-wrap;
    overflow-wrap: anywhere;
    max-height: 40vh;
    overflow-y: auto;
  }
  .erow {
    display: flex;
    gap: 8px;
    margin-top: 10px;
  }
  .erow span {
    flex: 1;
  }
  .erow button {
    display: inline-flex;
    gap: 6px;
    align-items: center;
    min-height: 44px;
    padding: 9px 14px;
    font-size: 15px;
  }
  /* 白底上的焦點框用藍色（同內文卡）；黃色會跟引文的螢光筆撞在一起 */
  .editor :focus-visible {
    outline-color: var(--blue);
  }
  .erow .primary {
    background: var(--blue);
    color: #fff;
  }
  /* ---------- 雙欄：固定高度，往右長出新欄，一次翻兩欄 ---------- */
  .deckapp[data-flow='cols'] .card,
  .deckapp[data-flow='vrl'] .card {
    overflow-x: auto;
    overflow-y: hidden;
    display: flex;
    flex-direction: column;
    padding-bottom: 22px;
    scrollbar-width: thin;
  }
  .deckapp[data-flow='cols'] .card > *,
  .deckapp[data-flow='vrl'] .card > * {
    max-width: none;
    margin-left: 0;
    margin-right: 0;
  }
  .deckapp[data-flow='cols'] .bkwrap {
    flex: 1;
    min-height: 0;
  }
  .deckapp[data-flow='cols'] .bk {
    /* 書本自己的樣式常給 body 加左右內距；雙欄時左右留白由卡片負責，不然每翻一頁就偏一點，露出第三欄 */
    padding-left: 0 !important;
    padding-right: 0 !important;
    height: 100%;
    column-count: 2;
    column-gap: 56px;
    column-fill: auto;
    column-rule: 1px solid var(--rule);
  }
  .deckapp[data-flow='cols'] .card {
    overflow-x: hidden;
  }
  /* 雙欄也照「一行最長」：卡片最寬＝兩欄＋中間欄距＋左右留白，螢幕更寬就置中，兩邊露出底色 */
  .deckapp[data-ncol='2'][data-flow='cols'] .card {
    justify-self: center;
    width: min(calc(100% - 16px), calc(2 * var(--measure-fs) + 56px + 2 * var(--pad)));
  }
  .deckapp[data-flow='page'] .card {
    overflow: hidden;
    touch-action: pan-x pan-y;
  }
  .deckapp[data-flow='cols'] .bk :global(img),
  .deckapp[data-flow='page'] .bk :global(img) {
    max-height: 70vh;
  }
  /* ---------- 直排：整張卡改成由右往左 ---------- */
  .deckapp[data-flow='vrl'] .card {
    /* Safari：旁邊任何文字一變（例如計數器），直排捲動區就被重設回開頭；隔離後就不會 */
    contain: size layout;
    writing-mode: vertical-rl;
    flex-direction: row;
    padding: 24px var(--pad);
  }
  .deckapp[data-flow='vrl'] .bk :global(img) {
    max-height: 100%;
    max-width: none;
    width: auto;
  }
  .deckapp[data-vertical='on'] .bk,
  .deckapp[data-vertical='on'] .bk :global(*) {
    writing-mode: vertical-rl !important;
  }
  .deckapp[data-vertical='off'] .bk,
  .deckapp[data-vertical='off'] .bk :global(*) {
    writing-mode: horizontal-tb !important;
  }

  /* ---------- 使用者的文字設定蓋過書本樣式 ---------- */
  .bk :global(:is(p, li, blockquote, dd, dt)) {
    line-height: var(--lh) !important;
  }
  .deckapp[data-font='sans'] .bk :global(:is(p, div, span, li, h1, h2, h3, h4, h5, h6, blockquote, td, th, a, em, strong, b, i, dd, dt)) {
    font-family: var(--sans) !important;
  }
  .deckapp[data-font='serif'] .bk :global(:is(p, div, span, li, h1, h2, h3, h4, h5, h6, blockquote, td, th, a, em, strong, b, i, dd, dt)) {
    font-family: var(--serif) !important;
  }
  .deckapp[data-font='kai'] .bk :global(:is(p, div, span, li, h1, h2, h3, h4, h5, h6, blockquote, td, th, a, em, strong, b, i, dd, dt)) {
    font-family: var(--kai) !important;
  }
  .deckapp[data-spacing='set'] .bk :global(p) {
    margin-top: 0 !important;
    margin-bottom: var(--pgap) !important;
  }
  .deckapp[data-indent='on'] .bk :global(p) {
    text-indent: 2em !important;
  }
  .deckapp[data-indent='off'] .bk :global(p) {
    text-indent: 0 !important;
  }
  /* 上下捲動不該能左右滑：備註小按鈕的點擊範圍會伸出內文右緣，把整頁撐寬幾點（表格、程式碼自己有橫向捲動） */
  .deckapp[data-flow='y'] .card {
    overflow-x: hidden;
  }
  /* 窄欄（手機）兩端對齊會把中文字距拉開：照書本時改靠左；雙欄與電子紙不受影響 */
  .deckapp[data-flow='y'] .card,
  .deckapp[data-flow='page'] .card {
    container-type: inline-size;
  }
  @container (max-width: 34em) {
    :global(:root:not([data-eink='true'])) .deckapp[data-align='book'] .bk :global(:is(p, li, blockquote, dd)) {
      text-align: start !important;
    }
  }
  .deckapp[data-align='justify'] .bk :global(p) {
    text-align: justify !important;
  }
  .deckapp[data-align='start'] .bk :global(p) {
    text-align: start !important;
  }
  /* 深色主題：書本常把字寫死成黑色，一律改成主題的字色 */
  :global(:root:is([data-theme='night'], [data-theme='ink'], [data-theme='navy'])) .bk :global(:is(p, div, span, li, h1, h2, h3, h4, h5, h6, blockquote, td, th, em, strong, b, i, dd, dt, section, figcaption)) {
    color: var(--ink) !important;
    background-color: transparent !important;
    border-color: var(--rule) !important;
  }
  :global(:root:is([data-theme='night'], [data-theme='ink'], [data-theme='navy'])) .bk :global(a) {
    color: var(--blue) !important;
  }
  :global(:root:is([data-theme='night'], [data-theme='ink'], [data-theme='navy'])) .bk :global(img) {
    filter: brightness(0.85);
  }
  :global(:root[data-eink='true']) .bk :global(*) {
    color: #000 !important;
  }
</style>
