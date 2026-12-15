# 訪客閱讀器 Implementation Plan

> **For agentic workers:** 照 task 順序做，每個 task 結束都要 `npm test` 全過、`npm run check` 0 errors，單獨 commit，回報 coordinator 後由 verifier 複驗。Steps 用 `- [ ]`。

**Goal:** `/s/<碼>` 從靜態頁換成並讀閱讀器的訪客模式：功能幾乎一樣，沒有聲音、不能寫入、不記進度，並附社群預覽卡片。

**Architecture:** 打包改相對路徑，伺服器在 `/s/assets/` 送同一包程式；`/s/<碼>` 送改寫過的 `index.html`（訪客 meta、預覽 meta、訪客 CSP）；前端最早就判斷訪客模式，關掉一載入就動作的模組，閱讀器改走 `/s/<碼>/item|md|marks` 三個唯讀入口。

**Tech Stack:** Svelte 5、Vite、Hono（Node）、better-sqlite3、node:test、Playwright（實測）。

**Spec:** `docs/superpowers/specs/2026-12-15-guest-reader-design.md`（commit 1bb6f0e）。執行者兩份都要讀。威脅模型細目：協作資料夾 `threat-model.md` T1–T12。

## Global Constraints

- 公開 repo：不准出現私人網域、Tailscale 位址、帳號；測試網域只用 example.com，文件用 `<網域>`。
- 逐檔 `git add`，不用 `-A`／`.`；不 commit `.impeccable/`。
- 登入使用者的行為不准變（反目標 6）；已登入瀏覽器開 `/s/<碼>` 時 `/api/*` 請求 0 筆（反目標 7）；開分享頁資料庫 0 變動（反目標 8）。
- `/s/` 所有回應帶 `Cache-Control: no-store`、`X-Robots-Tag: noindex, nofollow, noarchive`、`X-Content-Type-Options: nosniff`、`Referrer-Policy: no-referrer`；非 GET/HEAD 一律 405＋`Allow: GET, HEAD`。
- 訪客 CSP 原文：`default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self'; font-src 'self'; connect-src 'self'; media-src 'none'; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`
- 404 一律同一個回應（碼格式錯、不存在、已關、檔被刪、非 md、沒設 `publicBase`）；格式錯的碼不讀檔、不做重運算。
- 不准 push、部署、碰 Cloudflare、碰 MSI。

## Review Focus

1. Fred 自己已登入的瀏覽器開分享網址、關分頁 → 0 筆 `/api/*`、資料庫不變（T9）。Task 5 的已登入實測釘住。
2. 劃線偏移：消毒丟掉的標籤、插入的「查看原圖」、Fred 劃線時與分享時簡轉繁設定不同 → 劃線仍落在對的字上。Task 2 的單元測試釘住。
3. 相對路徑打壞登入版：離線外殼更新、存到手機、新版檢查、版本指紋。Task 1 的回歸測試釘住。
4. 預覽描述漏個人資訊：電子報頁首頁尾、信箱、網址進到 `og:description`。Task 2 測試釘住。
5. 訪客在翻頁／雙欄／直排看不到備註，或備註框還能寫。Task 4 與 Task 5 實測釘住。

---

### Task 1：相對路徑與登入版四處比對（前端，不碰 `server/`）

**Files:** `vite.config.ts`、`public/sw.js`、`src/lib/offline.ts`、`shared/build-id.ts`、`src/lib/update.ts`、`src/routes/Settings.svelte`；測試 `test/build-id.test.ts`、`test/offline.test.ts`，必要時新增 `test/relative-base.test.ts`。

**Interfaces:**
- Produces：`shared/build-id.ts` 的 `scriptFromHtml(html)` 對 `./assets/x.js` 與 `/assets/x.js` 都回 `/assets/x.js`（統一成根路徑）；其他三處用同一個換算。

- [ ] `vite.config.ts` 加 `base: './'`；`npx vite build` 後 `dist/index.html` 的程式與樣式是 `./assets/…`。
- [ ] 失敗測試：`scriptFromHtml` 吃 `src="./assets/index-ab.js"` 回 `/assets/index-ab.js`；舊寫法仍通過。
- [ ] 失敗測試：`sw.js` 的外殼網址抽取（抽出成可測函式或用現有測試方式）對新打包的 `index.html` 抽得到 `.js`，存快取的鍵是 `/assets/…`。
- [ ] 失敗測試：`offlineReady` 在快取鍵為 `/assets/…`、`index.html` 寫 `./assets/…` 時回 true。
- [ ] 失敗測試：`checkUpdate` 在舊 `/assets/old.js` → 新 `./assets/new.js` 時回「有新版」，同一支回「沒有」。
- [ ] 實作四處；`Settings.svelte` 版本指紋用同一個換算。
- [ ] `npm test`、`npm run check` 全過；commit。

### Task 2：伺服器訪客入口（`server/`，不碰前端）

**Files:** 新增 `server/guest.ts`；改 `server/main.ts`（`/s/` 路由段、robots）、`server/share-page.ts`（插入字加 `data-ui`、外連補 `noreferrer`、匯出消毒後樹與位置換算）；新增 `public/og.png`（1200×630，只有「並讀」字樣與圖示，不含私人資訊）；測試改 `test/share-routes.test.ts`、新增 `test/guest.test.ts`；`test/share-page.test.ts` 照舊要過。

**Interfaces:**
- Produces：
  - `GET /s/:code` → 改寫後的 `dist/index.html`：拿掉 manifest、apple-touch-icon、改 favicon 為 `/s/favicon.svg`；加 `<meta name="tandem-guest" content="<code>">`；加預覽 meta（設計「預覽」一節全部欄位）；訪客 CSP。打包檔不存在回 503。
  - `GET /s/:code/item` → `{ kind:'md', realKind:'md', title, author, lang, bilingual, imageBook, simplified, chapters, audio:null, cover:null, progress:null, settings:{ s2t }, share:{ marks, notes } }`，**沒有其他欄位**。
  - `GET /s/:code/md` → 消毒後 HTML（圖片 `/s/<碼>/img/<檔>`，插入字有 `data-ui`）。
  - `GET /s/:code/marks` → `[{ ch, start, end, note? }]`，只在分享帶劃線時有內容，`note` 只在帶備註時有。
  - `GET /s/assets/*`（只送 `dist/assets/` 實際存在的檔）、`GET /s/favicon.svg`、`GET /s/og.png`。
  - `/robots.txt`：設計列的預覽程式各一段 `Allow: /s/`＋`Disallow: /`，`User-agent: *` 段 `Disallow: /`。
- Consumes：`shareByCode`、`latestItem`（`server/share.ts`）；`parseHtmlTree`、`htmlMarkIndex`、`projectedMarks`（`server/marks.ts`）；`stripPersonalLinks`、`shareImages`（`server/share-page.ts`）。**不准呼叫 `itemDetail`。**

- [ ] 失敗測試（`test/guest.test.ts`）：
  - `item` 回應的 key 集合恰好等於上面清單；文章配了有聲書時 `kind` 仍是 `md`、`audio` 是 null。
  - `marks`：四種劃線（正常＋備註、unresolved、deleted、另一使用者）× 三種開關組合，只回該回的；不含 id、quote、user、origin。
  - 劃線位置：文章含有字的 `<svg>`、外部圖（插「查看原圖」）在劃線前面，回傳位置對消毒後 HTML 用 `indexTree`（跳過 `data-ui`）數，切出來的字等於原引文；Fred 劃線時 s2t 關、分享 s2t 開（含 `内存→記憶體` 這類改字數的詞），位置仍對；引文找不到的不送。
  - `md`：危險標籤、`style`、個人連結全照靜態頁規則處理；外連有 `rel="noreferrer noopener"`。
  - 預覽 meta：標題含 `"<>` 與 `</script>` 時正確跳脫；描述跳過 `data-ui`、重複大標、含網址或信箱的句子、含 `shareStripDomains` 或「在瀏覽器開啟」「退訂」類段落；`og:image` 挑第一張 png／jpg／jpeg／webp 本站圖，avif、svg 跳過，沒有就 `<publicBase>/s/og.png` 並帶寬高；`og:url` 用 `publicBase` 不用請求主機；s2t 開時標題描述作者轉繁、`og:locale` 為 `zh_TW`；404 頁沒有任何文章 meta。
  - 守門：六種無效情境三個入口全回同一個 404；非 GET 405；`/s`、`/s/` 不落進主站 `index.html`；`/s/assets/` 對 `..`、`%2e%2e`、反斜線、空字元、`sw.js`、`index.html`、不存在的檔回 404 不回 200 HTML；`/s/favicon.svg`、`/s/og.png` 只准 GET/HEAD；所有 `/s/` 回應帶 Global Constraints 的四個標頭。
  - 0 寫入：對一篇沒配過書庫編號的文章跑完整輪 GET，`user.db`、`catalog.db` 每張表前後內容相同。
  - robots.txt 內容逐行比對。
- [ ] `test/share-routes.test.ts`：把驗靜態頁 HTML 的斷言改成驗新版；守門類斷言保留。
- [ ] 實作，讓測試變綠。
- [ ] `npm test`、`npm run check`；commit。

### Task 3：前端最早的訪客判定與載入期副作用

**Files:** 新增 `src/lib/guest.ts`；改 `src/lib/api.ts`、`src/lib/session.svelte.ts`、`src/reader/player.ts`、`src/lib/prefs.svelte.ts`、`src/main.ts`、`src/App.svelte`；測試新增 `test/guest-boot.test.ts`（能用 node 測的部分）。

**Interfaces:**
- Produces：`src/lib/guest.ts` 匯出 `guestCode: string | null`（讀 `<meta name="tandem-guest">`，沒有 document 時是 null），**不 import 任何專案模組**。
- `prefs.svelte.ts` 的儲存鍵在 `guestCode` 有值時是 `tandem:guest:prefs`。

- [ ] 失敗測試：`guestCode` 有值時，`prefs` 讀寫 `tandem:guest:prefs`、不碰 `tandem:prefs`；`api.ts` 載入後觸發 `online` 事件不送任何請求。
- [ ] 實作：`api.ts` 的 `online` 監聽、`session.svelte.ts` 建 `Player` 與原生初始化、`player.ts` 的靜音 `Audio`、`main.ts` 的 `flush()` 與註冊 `sw.js`、`App.svelte` 的檢查新版與登入畫面，訪客模式全部不跑。訪客模式下 App 直接掛 Reader，hash 改了也不離開。
- [ ] `npm test`、`npm run check`；commit。

### Task 4：閱讀器的訪客模式

**Files:** `src/routes/Reader.svelte`、`src/reader/engine.ts`（內文網址可注入）、`src/routes/ViewPanel.svelte`（說明字）、必要時 `src/lib/offline.ts`。

**Interfaces:** Consumes Task 2 的三個入口、Task 3 的 `guestCode`。

- [ ] 讀取改走 `/s/<碼>/item|md|marks`；`id` 類用途（色條、localStorage 鍵）改用分享碼。
- [ ] 不顯示也不呼叫：聲音全部、劃線與備註編輯、選字工具列、進度存取（含 `pagehide`、`visibilitychange`、`onDestroy`）、分享面板、存到手機、`keepRecent`、`cacheMarks`、`syncOffline`、`cachedJson`、回書櫃、配對、書庫編號、新版提示、簡轉繁開關、空白鍵與 Shift＋方向鍵。分享不帶劃線時劃線分頁不顯示。
- [ ] 劃線清單用順序當 key，引文用 `book.ix` 依 `start`～`end` 切；在上下捲、翻頁、雙欄、直排點有備註的劃線都開唯讀備註檢視（無輸入框、無按鈕、⌘／Ctrl＋Enter 無作用）。
- [ ] 錯誤畫面拿掉「回書櫃」「到配對換一本原文」；說明字拿掉「播放」；分頁標題設文章標題。
- [ ] `npm test`、`npm run check`；commit。

### Task 5：實測腳本（verifier 與 coordinator 各自寫，不共用）

- [ ] 沒登入的無頭瀏覽器：操作設計列的每一項保留功能、四種版面、點圖放大、目錄、劃線清單、備註；記錄全部請求只有 `/s/` 開頭；DOM 沒有拿掉的功能；選字不跳工具列；改 hash 不離開。
- [ ] 已登入的無頭瀏覽器：先在 `/` 讀同篇、產生進度設定、裝 `sw.js`；同 context 開 `/s/<碼>` 操作後關分頁；`/api/*` 0 筆、兩個資料庫前後相同、主站 localStorage 不變。
- [ ] 登入版回歸：同篇劃線、進度、聲音、分享開關、存到手機、檢查新版都照舊。
- [ ] 預覽：用各家 User-Agent 抓 `/s/<碼>` 檢查 `<head>`。
