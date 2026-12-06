# Changelog ／ 更新紀錄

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
