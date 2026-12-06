# Changelog ／ 更新紀錄

## 0.4.0 - 2026-12-06

### Features ／ 功能
- Fullscreen on iPhone, which has no browser fullscreen: the button now hides the top bar and bottom buttons so the page fills the screen, with a small exit button in the top-right corner. Desktop and Android still use real browser fullscreen.
  iPhone 也能全螢幕：iPhone 不支援瀏覽器全螢幕，改成收起頂端列和底部按鈕，讓內文蓋滿畫面，右上角留一顆小鈕可以退出。電腦和 Android 照舊用瀏覽器全螢幕。

### Fixes ／ 修正
- The line length setting now works in the two-column layout. Before, each column was always half the card, so short, normal and long looked the same on a desktop; now the card is capped at two lines' worth plus the gap and centred.
  「一行最長」在雙欄版面現在有作用了。之前每欄固定是卡片的一半，電腦上切短、中、長看起來都一樣；現在卡片最寬只到兩欄加中間間距，螢幕更寬就置中。

## 0.3.0 - 2026-12-06

### Features ／ 功能
- A kai (楷體) typeface option in the view panel, using the bundled LXGW WenKai TC. It is split into 115 small files (4.7 MB in all) and a page loads only the pieces its characters need, so it also works offline. A font already installed on the device is used first.
  顯示面板的字體多了「楷體」，用並讀自帶的霞鶩文楷。字體切成 115 個小檔（共 4.7 MB），一頁只下載用到的字，離線也能用；裝置已裝這套字就直接用裝置的。

## 0.2.1 - 2026-12-06

### Fixes ／ 修正
- The highlights list now marks every line of a long quote; before, only the last line or two were coloured.
  畫線清單裡較長的引文，現在每一行都有螢光筆底色；之前只有最後一兩行有。

### Documentation ／ 文件
- README describes offline-first start, the ten recently opened items kept on the device, and Hardcover ratings.
  README 補上離線優先、最近打開的 10 本自動存手機，以及 Hardcover 評分。

## 0.2.0 - 2026-12-06

### Features ／ 功能
- Offline-first start: the home-screen app shows what is already on the device straight away (app shell, last book list, a book's cached details and highlights) and swaps in fresh data when the server answers, instead of waiting up to six seconds for the network.
  離線優先：主畫面 app 一打開就先顯示手機裡已有的東西（網站本身、上次的書櫃、這本書的資料與畫線），伺服器回應後再換成最新的，不再先等網路最多六秒。
- The last ten articles or books opened while online are kept on the device (text, images and styles, not audio) and open offline; the shelf tags them as recently read.
  連線時打開的最近 10 篇文章或書，會自動把內文、圖片與樣式存進手機（不含音檔），離線也打得開；書櫃標成「最近看過」。
- Book ratings from Hardcover: with `HARDCOVER_TOKEN` set, each EPUB is looked up by ISBN, then by title and author, and the shelf shows the average for books with at least ten ratings. Without a token nothing is sent.
  Hardcover 評分：設了 `HARDCOVER_TOKEN`，每本 EPUB 會先用 ISBN、再用書名加作者查評分，至少十人評分的書在書櫃顯示平均星數。沒設就不會向外送任何東西。

## 0.1.1 - 2026-12-06

### Fixes ／ 修正
- The shelf now fetches the book list again when a home-screen web app comes back from the background, so newly added articles and books show up without reopening the app.
  主畫面網頁 app 從背景切回來時，書櫃會重新抓清單；新加入的文章和書不用重開 app 就看得到。

## 0.1.0 - 2026-12-06

First public release. ／ 第一次公開。

### Features ／ 功能
- Read EPUBs in their own layout while the audiobook plays; the sentence being read is highlighted (WebVTT cues aligned to the book text). Bilingual books can show both languages or one.
  EPUB 原排版跟讀：聲音唸到哪就標到哪（VTT 字幕對齊書本文字）；中英對照書可切換顯示語言。
- One position for reading and listening, synced across devices, with a "go back" button after jumps.
  讀和聽共用一個位置、跨裝置同步；跳轉後有「回到剛才」。
- Offline books (with audio) as a home-screen web app, including byte-range audio for Safari.
  整本書連聲音存到手機離線用（含 Safari 的分段讀音檔）。
- Highlights and notes per user; vertical Chinese with clean page turns, two-column paging, scrolling; five themes and an e-ink mode; typography options; Simplified → Traditional display.
  每人分開的畫線與備註；中文直排翻頁、寬螢幕雙欄、捲動；五個主題與電子紙模式；排版選項；簡轉繁。
- Markdown articles with optional audio; automatic audio ↔ book pairing with manual fixes.
  Markdown 文章（可配聲音）；有聲書與原文自動配對，配不到可手動指定。
- Sign-in through Tailscale, Cloudflare Access (signed JWT) or a password; a `users` map keeps each person's data separate.
  可用 Tailscale、Cloudflare Access（驗簽）或密碼登入；`users` 名單讓每個人的資料分開。
- For AI agents: a read-only API and the `skills/tandem` agent skill (`now`, `new`, `text`, `toc`, `marks`, `search`, `history`), with a position-quality flag.
  給 AI 助手：唯讀介面與 `skills/tandem` 技能（七個子指令），回報位置可信度。

### Security ／ 安全
- Book HTML is sanitised and served under a strict Content-Security-Policy; book files never run as pages or scripts.
  書的內文經過清理，並在嚴格的內容安全政策下顯示；書裡的檔案不會被當成網頁或程式執行。
- Password login: signed session cookie, constant-time comparison, ten wrong guesses per minute.
  密碼登入：簽名的登入憑證、固定時間比對、每分鐘最多猜錯 10 次。
