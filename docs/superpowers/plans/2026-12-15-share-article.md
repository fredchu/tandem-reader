# 單篇文章分享（只讀文字）實作計畫

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 文章（md）可以開分享，產生免登入的 `/s/<碼>` 唯讀頁，可選帶劃線、帶備註；關掉就失效。

**Architecture:** 伺服器新增兩個模組：`server/share.ts` 管分享紀錄（user.db 新表），`server/share-page.ts` 把文章排成一頁完整 HTML（劃線用跟閱讀器同一套文字索引疊上去）。`server/main.ts` 加管理 API（照原本登入規則）與兩條免登入路徑。前端在閱讀器選單與設定頁加操作。

**Tech Stack:** Node 22、Hono、better-sqlite3、fast-xml-parser（沿用 `server/marks.ts` 的解析設定）、Svelte 5、`node --test`。

**Spec:** `docs/superpowers/specs/2026-12-15-share-article-design.md`

**Branch:** 從 `native-app` 開 `share` 分支（`native-app` 是目前線上版本）。

## Global Constraints

- 公開 repo：程式、測試、文件不准出現私人網址、Tailscale 位址、帳號、電子報收件網域。測試一律用 `example.com`、`news.example.com`。
- 只開放 `kind === 'md'`。電子書、音檔不能分享。
- 隨機碼：`randomBytes(16).toString('base64url')`（128 位元，22 字元）。路由只接受 `/^[A-Za-z0-9_-]{22}$/`。
- 關掉＝刪紀錄；重開＝新碼。改「帶劃線／帶備註／簡轉繁」不換碼。
- 一個使用者對同一篇（沿 `successors` 找到的最新版）最多一筆分享。
- 免登入的只有 `GET /s/<碼>`、`GET /s/<碼>/img/<檔名>`（HEAD 跟著 GET）；`/s/*` 其他方法回 405。其他路徑登入檢查一個字都不改。
- 分享頁與分享圖片回應標頭：`Cache-Control: no-store`、`X-Robots-Tag: noindex, nofollow, noarchive`、`X-Content-Type-Options: nosniff`、`Referrer-Policy: no-referrer`。分享頁 CSP：`default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`。HTML 內 `<meta name="robots" content="noindex, nofollow, noarchive">`。
- 碼不存在／已關／文章不在書庫：404，內文只有「這個分享已關閉或不存在」。
- 沒勾帶劃線：回應裡沒有 `<mark`、沒有備註。沒勾帶備註：任何備註字串都不出現在回應裡。
- 個人連結規則（連結網址或連結文字命中即拿掉 `<a>`，保留文字）：`unsubscribe`、`manage`、`preferences`、`view in browser`、`退訂`、`取消訂閱`（英文不分大小寫），以及網址主機是設定 `shareStripDomains` 任一網域或其子網域。
- 外部圖片（不是 `/api/img/` 的 `<img>`）換成 `<a href="原網址" target="_blank" rel="noreferrer noopener">查看原圖</a>`。
- 新設定：`publicBase`（例 `https://read.example.com`，去尾斜線）、`shareStripDomains`（字串陣列）。`publicBase` 沒設 → `/api/me` 回 `publicBase: null`，前端不顯示分享；管理 API 回 404。
- 對外網址＝`${publicBase}/s/${code}`，不用請求的主機名。
- 文案照規格原字：「分享」「帶劃線」「帶備註」「複製網址」「分享中的文章」「文章已不在書庫」「這個分享已關閉或不存在」。

## Review Focus

1. **劃線跨過粗體、連結等標籤**：一段劃線橫跨 `<strong>` 內外時，分享頁要把每一段文字都標起來，標籤結構不能壞。→ Task 2 `highlights across inline tags`。
2. **備註內含 HTML 或引號**（例 `<script>`、`"`）：分享頁要當純文字顯示，不能變成標籤或屬性。→ Task 2 `escapes note text`。
3. **文章改版後找不回位置的劃線**（`unresolved`）：分享頁跳過，不能標錯位置。→ Task 3 路由測試 `skips unresolved marks`（用 successors 造一筆舊版劃線）。
4. **Fred 自己的瀏覽器已裝 service worker**：點自己的分享網址時，service worker 不能回閱讀器外殼，要直接去伺服器拿分享頁。→ Task 4 `sw.js` 改動與驗證步驟。
5. **怪碼與路徑穿越**：`/s/../api/library`、`/s/<碼>/img/..%2Fx`、太短的碼、`/s/<碼>/img/` 拿別篇的圖：一律 404，不洩漏內容。→ Task 3 `rejects odd codes and foreign images`。

---

### Task 1: 設定、資料表、分享紀錄

**Files:**
- Modify: `server/config.ts`（`Config` 加 `publicBase: string | null`、`shareStripDomains: string[]`，從 yaml 讀，沒設給 `null`／`[]`）
- Modify: `server/db.ts`（user.db 加表）
- Create: `server/share.ts`
- Test: `test/share-store.test.ts`

**Interfaces:**
- Produces（`server/share.ts`）：
  - `type Share = { code: string; user: string; item: string; marks: boolean; notes: boolean; s2t: boolean; created: number }`
  - `latestItem(db: Dbs, id: string): string | null`：沿 `successors` 走到 catalog 裡存在的版本；有環或走不到回 `null`。
  - `shareFor(db: Dbs, user: string, item: string): Share | null`：此使用者所有分享中，`latestItem(share.item) === latestItem(item)` 的那筆。
  - `putShare(db: Dbs, user: string, item: string, o: { marks: boolean; notes: boolean; s2t: boolean }): Share`：已有就更新三個旗標（碼不變），沒有就新建；文章不存在丟 `new ShareError('not-found')`，不是 md 丟 `new ShareError('not-md')`。
  - `deleteShare(db: Dbs, user: string, code: string): boolean`（只刪自己的）
  - `listShares(db: Dbs, user: string): (Share & { latest: string | null; title: string | null })[]`（新到舊）
  - `shareByCode(db: Dbs, code: string): Share | null`（碼不合 `/^[A-Za-z0-9_-]{22}$/` 直接回 `null`）
  - `class ShareError extends Error { code: 'not-found' | 'not-md' }`

- [ ] **Step 1: 加資料表**

```sql
create table if not exists shares (
  code text primary key, user text not null, item text not null,
  marks integer not null, notes integer not null, s2t integer not null, created integer not null
);
create index if not exists shares_user on shares(user);
```

- [ ] **Step 2: 寫失敗的測試 `test/share-store.test.ts`**

用 `openDbs(mkdtempSync(...))`，在 catalog `versions` 插入 `md1`（kind md）、`ep1`（kind epub），測試：
- `putShare(db,'me','md1',{marks:true,notes:false,s2t:false}).code` 符合 `/^[A-Za-z0-9_-]{22}$/`
- 再 `putShare` 改 `notes:true` → 同一個碼，`shareFor(...).notes === true`
- `putShare(db,'me','ep1',…)` 丟 `ShareError` 且 `.code === 'not-md'`；不存在的 id 丟 `'not-found'`
- 改版：catalog 加 `md2`、刪掉 `md1`、`successors` 插 `(md1, md2)` → `shareFor(db,'me','md2')` 拿到原本那筆；`putShare(db,'me','md2',…)` 碼不變（不新增第二筆，`listShares` 長度 1）
- `deleteShare(db,'other',code) === false`；`deleteShare(db,'me',code) === true` 後 `shareByCode(db,code) === null`；再 `putShare` 拿到**不同**的碼
- `shareByCode(db,'short') === null`
- 文章從書庫消失（刪 `md2` 版本）→ `listShares` 那筆 `latest === null`、`title === null`

- [ ] **Step 3: 跑測試確認失敗**

Run: `node --test --experimental-strip-types test/share-store.test.ts`
Expected: FAIL（找不到 `server/share.ts`）

- [ ] **Step 4: 實作 `server/share.ts` 與 config 兩個欄位**

- [ ] **Step 5: 跑測試確認通過**

Run: `node --test --experimental-strip-types test/share-store.test.ts`
Expected: PASS

- [ ] **Step 6: Commit**

```bash
git add server/config.ts server/db.ts server/share.ts test/share-store.test.ts
git commit -m "feat: 分享紀錄（每篇一筆、沿改版找最新、關掉即刪）"
```

### Task 2: 分享頁排版

**Files:**
- Modify: `server/marks.ts`（把 `htmlMarkIndex` 裡「清理 → 驗證 → 解析成 `Node` 樹」那段抽成 `export function parseHtmlTree(html: string): Node`，並 `export type Node`；`htmlMarkIndex` 改呼叫它，行為不變）
- Create: `server/share-page.ts`
- Test: `test/share-page.test.ts`

**Interfaces:**
- Consumes: `parseHtmlTree`、`indexTree`（`shared/mark-index.ts`），跟 `htmlMarkIndex` 用同一組 `tree` 存取函式與 `convert`。
- Produces（`server/share-page.ts`）：
  - `PERSONAL_LINK: RegExp[]`（Global Constraints 那六個字樣）
  - `stripPersonalLinks(html: string, domains: string[]): string`
  - `shareImages(html: string): Set<string>`：`renderMd` 輸出裡 `/api/img/<檔名>` 的檔名（已解碼）
  - `sharePage(o: { code: string; title: string; author: string | null; html: string; marks: { start: number; end: number; note: string | null }[] | null; notes: boolean; s2t: boolean }): string`：完整 HTML 文件。`html` 是 `renderMd` 的輸出；`marks` 為 `null` 表示不帶劃線；`s2t` 為真時本文文字用 `Converter({ from: 'cn', to: 'twp' })` 轉，劃線位置就是在轉過的文字上算的。
  - `notFoundPage(): string`

疊劃線的做法（簽名和測試決定不了的部分）：用 `parseHtmlTree` 解析，`indexTree` 算出 `T/nodes/ni/off`；每段劃線 `[start,end)` 轉成「第幾個文字節點、節點內第幾個字元」的切點；序列化整棵樹時，文字節點依切點切開，劃線部分包 `<mark>`，每段劃線最後一截後面接 `<span class="note">備註：…</span>`（只在 `notes` 為真且有備註時）。屬性與文字一律跳脫 `& < > "`。外部圖片換「查看原圖」、`/api/img/x` 換成 `/s/<碼>/img/x`、拿掉個人連結，這三件在序列化前用字串處理做完（劃線位置只看文字，不受影響）。

- [ ] **Step 1: 寫失敗的測試 `test/share-page.test.ts`**

- `highlights across inline tags`：`html='<p>甲乙<strong>丙丁</strong>戊</p>'`，劃線 `start:1,end:4` → 輸出含 `乙</mark>` 與 `<strong><mark>丙丁</mark></strong><mark>戊`（或等價的逐段包法），且 `parseHtmlTree` 能再解析輸出的 `<article>` 內容（沒壞標籤）
- `escapes note text`：備註 `'<script>x</script>"'`、`notes:true` → 輸出含 `&lt;script&gt;`，不含 `<script>`
- `no notes when notes off`：備註 `'祕密備註'`、`notes:false` → 輸出不含 `祕密備註`，但含 `<mark`
- `no marks when marks null`：`marks:null` → 不含 `<mark`、不含 `class="note"`
- `s2t converts text and keeps positions`：`html='<p>简体内存</p>'`、`s2t:true`，劃線取 `htmlMarkIndex(html, 轉換).T` 裡「記憶體」的位置 → 輸出含 `<mark>記憶體</mark>`
- `strips personal links`：`<a href="https://x.example.com/unsubscribe?u=1">退訂</a>`、`<a href="https://news.example.com/p">看全文</a>`（`domains:['news.example.com']`）、`<a href="https://ok.example.com">正常</a>` → 前兩個只剩文字，第三個保留 `href`
- `external image becomes link`：`<img src="https://cdn.example.com/a.png">` → 含 `查看原圖` 與 `rel="noreferrer noopener"`，不含 `<img src="https://`
- `local image rewritten`：`<img src="/api/img/a%20b.png">`、`code:'C'.repeat(22)` → 含 `src="/s/CCCCCCCCCCCCCCCCCCCCCC/img/a%20b.png"`；`shareImages` 回 `Set(['a b.png'])`
- `robots meta`：輸出含 `<meta name="robots" content="noindex, nofollow, noarchive">`，不含 `<script`

- [ ] **Step 2: 跑測試確認失敗**

Run: `node --test --experimental-strip-types test/share-page.test.ts`
Expected: FAIL

- [ ] **Step 3: 實作 `parseHtmlTree` 抽取與 `server/share-page.ts`**

頁面樣式寫在 `<style>`（CSP 允許 inline style），顏色、字體、行寬照 `DESIGN.md`；手機與電腦都要好讀。頁尾一行小字「由並讀分享」。不放任何指回書庫的連結。

- [ ] **Step 4: 跑這支和既有劃線測試**

Run: `node --test --experimental-strip-types test/share-page.test.ts test/mark-index.test.ts test/marks-html-audit.test.ts test/marks-projection.test.ts`
Expected: 全 PASS

- [ ] **Step 5: Commit**

```bash
git add server/marks.ts server/share-page.ts test/share-page.test.ts
git commit -m "feat: 分享頁排版（同一套文字索引疊劃線、拿掉個人連結、外部圖改連結）"
```

### Task 3: 路由與守門

**Files:**
- Modify: `server/main.ts`
- Test: `test/share-routes.test.ts`（照 `test/marks-successors.test.ts` 的做法：暫存資料夾放 md、`spawn` 真的伺服器、`freePort()`）

**Interfaces:**
- Consumes: Task 1 全部、Task 2 `sharePage`／`notFoundPage`／`shareImages`／`stripPersonalLinks`、`projectedMarks(db, share.user, { item: latest, images: cfg.images, s2t: share.s2t })`（過濾 `unresolved`）。
- Produces（前端會用）：
  - `GET /api/me` 多回 `publicBase: string | null`
  - `GET /api/share/:id` → `ShareView | {}`
  - `PUT /api/share/:id`（body `{ marks: boolean, notes: boolean, s2t: boolean }`）→ `ShareView`；非 md 400 `{error:'not-md'}`；找不到 404
  - `DELETE /api/shares/:code` → `{ ok: boolean }`
  - `GET /api/shares` → `ShareView[]`
  - `type ShareView = { code: string; item: string | null; title: string | null; marks: boolean; notes: boolean; s2t: boolean; url: string; created: number }`（`item`/`title` 為 `null` 表示文章已不在書庫）
  - 以上管理 API 在 `cfg.publicBase` 為 `null` 時一律 404。
  - `GET /s/:code`、`GET /s/:code/img/:name`、`app.all('/s/*')` 其他方法 405（`Allow: GET, HEAD`）、`GET /robots.txt` 回 `User-agent: *\nDisallow: /\n`
- `/s/` 路由要註冊在 `app.get('*')` 之前；`/s/` 不在 `/api/*` 底下，所以不經過登入中介層，這是刻意的。

- [ ] **Step 1: 寫失敗的測試 `test/share-routes.test.ts`**

伺服器 env 用 `tandem.yaml`（`TANDEM_CONFIG`）設 `users: { a@example.com: me }`、`publicBase: https://read.example.com`、`shareStripDomains: [news.example.com]`，請求帶 `Tailscale-User-Login: a@example.com` 當「已登入」。測試：
- `gate unchanged`：不帶身分打 `/api/library`、`/api/shares`、`/api/share/<id>` → 403；不帶身分打 `/` → 跟改動前同樣 200（前端外殼）
- 已登入 `PUT /api/share/<md id>` `{marks:true,notes:false,s2t:false}` → `url === 'https://read.example.com/s/' + code`
- 已登入先 `POST /api/marks` 一筆帶備註 `'祕密備註'` 的劃線；不帶身分 `GET /s/<code>` → 200，含 `<mark`、不含 `祕密備註`；標頭 `cache-control: no-store`、`x-robots-tag: noindex, nofollow, noarchive`、`content-security-policy` 含 `img-src 'self'`
- `PUT` 改 `notes:true` → 同一個碼，頁面含 `祕密備註`
- `POST /s/<code>`、`PUT /s/<code>` → 405
- `rejects odd codes and foreign images`：`/s/short` 404；`/s/<code>/img/別篇.png`（存在於 images 資料夾但不在本篇）404；`/s/<code>/img/本篇.png` 200 且 `cache-control: no-store`；`/s/<code>/img/..%2Fx` 404；`/s/../api/library` 不回書目 JSON
- `skips unresolved marks`：改 md 檔內容讓劃線那句消失並重掃（`POST /api/rescan`，等 `/api/status` 掃完）→ 分享頁 200，不含那段 `<mark>`；`GET /api/shares` 那筆 `item` 是新版 id（碼沒變）
- 非 md：`PUT /api/share/<epub id>` 400（fixture 可用 `test/fixtures` 既有 epub；沒有就略過這條並在 Task 1 單元測試已涵蓋）
- `DELETE /api/shares/<code>` → 之後 `/s/<code>` 404 且內文只有「這個分享已關閉或不存在」；再 `PUT` 拿到不同的碼
- `/robots.txt` 含 `Disallow: /`
- `publicBase` 沒設時（另起一台不設的伺服器，或同檔用第二個 test）`GET /api/share/<id>` 404、`/api/me` 的 `publicBase === null`

- [ ] **Step 2: 跑測試確認失敗**

Run: `node --test --experimental-strip-types test/share-routes.test.ts`
Expected: FAIL

- [ ] **Step 3: 在 `server/main.ts` 實作上述路由與 `/api/me` 欄位**

`/s/:code/img/:name`：先 `shareByCode` → `latestItem` → 讀 md → `shareImages(renderMd(...))` 含這個檔名才用 `imgFile(cfg.images, name)` 送出。

- [ ] **Step 4: 跑這支與全部測試**

Run: `npm test`
Expected: 全 PASS（2 支 Chrome 測試若在本機逾時，跟改動前比對同樣逾時才可接受，要記錄）

- [ ] **Step 5: Commit**

```bash
git add server/main.ts test/share-routes.test.ts
git commit -m "feat: 分享管理 API 與免登入的 /s/ 分享頁（只准 GET、no-store、禁收錄）"
```

### Task 4: 前端操作與 service worker

**Files:**
- Modify: `public/sw.js`（`fetch` 監聽裡，`/api/` 判斷之前加：`/s/` 開頭或 `/robots.txt` 直接 `return`，不攔）
- Modify: `src/lib/api.ts`（`ShareView` 型別與 `getShare(id)`、`putShare(id, o)`、`deleteShare(code)`、`listShares()`，用既有 `getJson`／`send`）
- Modify: `src/routes/Reader.svelte`
- Modify: `src/routes/Settings.svelte`

**Interfaces:**
- Consumes: Task 3 的 API 與 `ShareView`。

- [ ] **Step 1: `sw.js` 放行 `/s/`**

- [ ] **Step 2: 閱讀器分享區塊**

位置：顯示側欄「存到手機」那個 `.opt` 下面。只在 `item.realKind === 'md'` 且 `/api/me` 的 `publicBase` 不是 `null` 時出現。內容：
- 開關「分享」：打開 → `putShare(id, { marks, notes, s2t: 目前實際生效的簡轉繁 })`；關掉 → `deleteShare(code)`
- 打開後顯示兩個勾選「帶劃線」「帶備註」（預設都勾；「帶備註」在沒勾「帶劃線」時停用），改了就 `putShare`
- 網址文字與「複製網址」按鈕（`navigator.clipboard.writeText`，成功 `toast('已複製')`）
- `setS2T(v)` 裡，這篇有分享時同步 `putShare(id, { ...目前旗標, s2t: v })`
- 實際生效的簡轉繁＝`item.settings.s2t ?? (prefs.s2t && simplified)`（跟現有 `setS2T`／`marksUrl` 同一個運算式）

- [ ] **Step 3: 設定頁「分享中的文章」**

一個 `<section>`，`<h2>分享中的文章</h2>`；`publicBase` 為 `null` 或清單空時整段不出現。每筆：標題（`title === null` 顯示「文章已不在書庫」）、帶了什麼（「帶劃線」「帶備註」）、「複製網址」、「關掉」（`deleteShare` 後從清單移除）。

- [ ] **Step 4: 型別檢查與測試**

Run: `npm run check && npm test`
Expected: `0 ERRORS`；測試全 PASS

- [ ] **Step 5: 自己在瀏覽器走一次**

本機起伺服器（設 `publicBase`），用無頭 Chrome（`--mute-audio`）：開一篇 md → 打開分享 → 拿到網址 → 用**沒帶身分**的另一個請求打開 → 看得到文章與劃線；關掉分享 → 同網址 404。截圖手機寬度與電腦寬度各一張，確認排版。

- [ ] **Step 6: Commit**

```bash
git add public/sw.js src/lib/api.ts src/routes/Reader.svelte src/routes/Settings.svelte
git commit -m "feat: 閱讀器分享開關與設定頁分享清單；service worker 不攔 /s/"
```

## 交付後（不在本計畫的程式範圍）

依規格「部署順序」：Pro CC 自己跑過 → 問 Fred 部署（MSI `tandem.yaml` 加 `publicBase`、`shareStripDomains`，值不進 repo）→ 問 Fred 改 Cloudflare（`/s/` 免登入、擋 AI 爬蟲）→ 沒登入的瀏覽器實測。
