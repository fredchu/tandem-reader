# 畫線接續第二輪驗證

基準：40c73e3；本輪不改資料列的原始 item／位置／quote，仍採讀取時投影。未修改 public/sw.js、未新增依賴、未 push／部署。

## 實作與測試對照

| 審查項 | 實作 | 對應測試（名稱皆可搜尋） |
|---|---|---|
| 1 | Reader、離線存檔、cacheMarks 共用 `marksUrl(id, s2t)`；伺服器只建該座標索引；切換 s2t 後重抓 | `R2 #1: only the requested rendered s2t coordinates...`；`R2 #1 #10: all reader/offline mark URLs...`；既有 Markdown 測試改用 >=6 字繁體引文並保留短引文反例 |
| 2 | target 每一步先停於活版本；scan 寫 old→new 前刪 old=new 那列 | `R2 #2: live A stops A-B-A cycle...`；`R2 #2: real scan A-B-C-A...`（更長的實際回滾鏈） |
| 3 | 先讀原章；逐章重定位且讓出事件迴圈；程序級 LRU 最多256章／800萬 UTF-16字元；鍵=版本:章:s2t；只反查前驅後按 marks_item 查相關列；版本按 id 查詢 | `R2 #3 #12: 300-chapter cold/warm...`；`R2 #3: real HTTP 300-chapter cold/warm...` |
| 4 | 先剝註解/style，只檢查文字的帶分號實體；XML 結構驗證；拒絕 CDATA 與非 void 自閉合標籤 | `R2 #4 #11: attribute ampersands...`；`R2 #4: report conservative projection acceptance...` |
| 5 | 同章 indexWords 長度>=6，跨章>=12；原位核對無門檻；不唯一或2000字截斷的重定位拒絕 | `R2 #5: short quotes verify in place...` |
| 6 | selectionMark 從 cloneContents 剔除 noteref／sup>a 及其他索引跳過節點，只影響新畫線 | `R2 #6: real browser selectionMark...`（實際 Chrome DOM，完整 quote 與 start/end 比對） |
| 7 | audio 或最終配對 cuemap.rate<0.5 不做 EPUB 投影；原版畫線不變 | `R2 #7: audio and lowAlign successors...` |
| 8 | 已存在、屬於本人的 id 直接 UPDATE note/color/updated/deleted | `R2 #8: edit a missing-book mark with null item...`（真 HTTP） |
| 9 | 單章讀取／解析例外只讓該章 unresolved，不再整本失效；壞章不猜到其他章 | `R2 #9 #11: a missing or malformed chapter...`（其他好章還刻意含壞章引文，仍不猜） |
| 10 | marks/:id 不在 versions 回404；refresh 的 rejected promise→null，不覆蓋已有 marks | `R2 #10: obsolete marks endpoint...`（真 HTTP）與 `R2 #1 #10...`（讀取前端實際 guard 的契約檢查） |
| 11 | 不再有雙索引陣列；改成單一 `text?.length ?? 0` | #4/#9 缺章與無法解析案例；舊寫法靠短路不一定能獨立重現 TypeError，屬結構性消除 |
| 12 | 每本建 href→index Map，sanitize callback O(1) | #3效能情境；單獨 Map 重構不改可觀察結果，不能孤立成舊碼必敗的功能斷言 |

全站 `/api/marks` 與 `/api/now`：每本先查該 user+id 的 settings.s2t；未設定則用該書 `meta.simplified`，不讀瀏覽器全域 prefs（伺服器不可得）。Reader 明確傳入 `settings.s2t ?? (prefs.s2t && simplified)`，因此不會混用兩套偏移。

## 修改前失敗證據

`baseline-40c73e3.log` 為完整輸出。建立獨立 `/tmp/tandem-marks-r2-baseline`，由 `git archive 40c73e3` 展開，連結同一份 node_modules/dist，僅複製新增的兩個 round2 測試與增補的 marks-successors 測試，再執行：

```
node --experimental-strip-types --test test/marks-round2*.test.ts test/marks-successors.test.ts
```

結果 pass 0 / fail 13；#1/#2/#4/#5/#6/#7/#9/#10 皆命中舊行為差異，#8 為真 HTTP 編輯失敗。效能案例在舊實作大量同步建立全書雙索引，逼近 Node 4GB heap 後 OOM，HTTP 測試因此 fetch failed，無可用的舊碼耗時數字；不把 OOM 說成某個延遲值。#11/#12 為 nit，無獨立舊碼必敗行為，見上表。新增的真書 audit 是觀察性報告，沒有宣稱它在舊碼必敗。

兩項原有測試與新裁決矛盾，已經 operator 明確授權調整：繁體短引文改為長引文重定位＋短引文 unresolved；cycle 改期待活 C，移除活版本後仍 null。

## sanitizeDoc 證據與真書抽查

實測輸出（並非良構保證）：

```
<p>1 < 2 and 3 > 1</p>
<p><![CDATA[Hello CDATA]]></p>
<p><a epub:type="noteref" />Hello world</p>
```

上列皆拒絕投影；文字中正規 `&amp;`、遠端圖片 `?w=800&fmt=webp`、註解/style 中未知實體均不誤殺。

`real-epub-audit.log`：

- `test/fixtures/lunyu-vertical.epub`：2章，拒絕0。
- Think Again：23章，拒絕7（封面、標題頁、章扉頁，全部為 SVG 自閉合 image）。
- audiblez 中文真書：3章，拒絕1（SVG 封面）。
- Calibre Quick Start Guide：14章，拒絕1（SVG 封面）。
- dushu379 日報：2章，拒絕1（SVG 封面）。

合計44章，10章被拒，全為影像頁；正文34章無拒絕。另既有 mark-index 真 Chrome 測試仍逐字比較論語＋註腳 fixture 的完整 legacy/shared/server 索引。operator 已接受此影像頁拒絕策略。

重跑抽查：`TANDEM_MARKS_AUDIT_BOOKS='["/absolute/book.epub", ...]' node --experimental-strip-types --test test/marks-html-audit.test.ts`。

## 效能與畫面

真 HTTP（同一個獨立啟動的 production server/main.ts，真 SQLite、真 ZIP readEntry、300章/本，每章54,007 bytes（約52.7KiB） 中文 HTML，13本都含 predecessor 畫線）：

- `/api/marks/http-perf-0?s2t=1` 首次10.78ms、第二次2.61ms。
- `/api/now` 跨13本換過版書首次126.92ms。
- `/api/now` 先冷跑 s2t=0；單書 API 再用 s2t=1 的獨立冷索引，不互相預熱。
- 數字只計 HTTP 請求，未計 fixture 產檔；全套並行測試中的實測，非 mock。

真瀏覽器：`TANDEM_MARKS_UI=1 node --experimental-strip-types --test test/marks-successors.test.ts` 通過。清單顯示 unresolved 引文／備註、可編輯存回原 id、unresolved 不畫、重定位內文正確畫在 Alpha quotation；截圖 `/tmp/tandem-marks-ui.png`。舊版離線書的完整 SW reload 互動未另跑，#10 由真 HTTP404＋實際 refresh guard 契約驗證，不宣稱已做該情境整體 UI 測試。

## 驗證輸出尾段

```
# tests 71
# suites 0
# pass 71
# fail 0
# cancelled 0
# skipped 0
# todo 0
```

```
svelte-check found 0 errors and 1 warning in 1 file
```

warning 為既有 Reader.svelte 的 imageBaseW non_reactive_update，未在 ownership 以外擴改。

```
✓ built in 465ms
  dist-server/main.js  82.8kb
⚡ Done in 4ms
```

`git diff --check` 通過。
