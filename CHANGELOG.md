# Changelog ／ 更新紀錄

## Unreleased ／ 未發布

### Features ／ 功能
- Full-text search: typing two or more characters in the shelf's search box also lists passages found inside books, articles and transcripts, in traditional or simplified Chinese. Opening a result shows that passage without touching your saved place; choose "go back to where I was" or "read from here". The index (`search.db` in the data folder) is built in the background after the next scan and can be deleted and rebuilt at any time. New endpoint: `GET /api/search/text`. Share guests cannot search.
  搜內文：書櫃的搜尋框打兩個字以上，也會列出書、文章、逐字稿裡的段落，繁體簡體互相找得到。點開只是「查看中」，不會動到原本的進度；可以按「回到原本讀的地方」或「從這裡讀」。索引（資料夾裡的 `search.db`）在下次掃描後於背景建立，刪掉會自己重建。新介面 `GET /api/search/text`。分享頁的訪客不能搜尋。
- Search by meaning (optional, off by default): with `meaning: { url, token }` set, the shelf search also lists passages that are about what you typed even when they use other words, under their own heading. Tandem only asks an external service for positions and builds the results itself; when that service can't be reached the page says so and full-text search works as before. The service is not included; the contract is in `docs/search-meaning.md`. New endpoints: `GET /api/search/meaning`, `GET /api/search/books`, `GET /api/search/raw/:id`. Share guests cannot use them.
  用意思找（選用，預設關閉）：設定 `meaning: { url, token }` 後，書櫃搜尋會多一區「意思相近的段落」，用字不同但在講同一件事的也找得到。Tandem 只向外部服務問位置，結果自己產生；服務連不上時會說明，搜內文照常。服務本身不附，介面約定見 `docs/search-meaning.md`。新介面 `GET /api/search/meaning`、`GET /api/search/books`、`GET /api/search/raw/:id`。分享頁的訪客不能用。
- The shelf has a fullscreen button too (or press F). Fullscreen now carries over between the shelf and the reader. On iPhone, where there is no browser fullscreen, it hides the shelf's top bar and leaves a small exit button in the top-right corner.
  書櫃也有全螢幕按鈕（電腦也可以按 F）。在書櫃和閱讀頁之間切換時，全螢幕會保持。iPhone 不支援瀏覽器全螢幕，改成收起書櫃的頂端列，右上角留一顆小鈕可以退出。
- The shelf and the reader have a refresh button, for installed web apps that have no browser reload. It also picks up a new version if there is one, and stays put with a message when the server can't be reached.
  書櫃和閱讀頁都有重新整理鍵，給裝成 app、沒有瀏覽器重新整理可按的人用。有新版會一起換；連不上伺服器時留在原畫面並提示。

### Fixes ／ 修正
- Sorting by publication date no longer buries articles that have no publication date (such as clipped posts): they are placed by the date they were added. Undated books still come last, and the added date is never shown as a publication date.
  照發表日排時，沒有發表日的文章（例如剪藏的推文）不再沉到最底，改照加入日排。沒有日期的書仍排最後；加入日不會被當成發表日顯示。
- Sharing settings can name the existing share code. A delayed request for a share that has since been turned off or replaced now gets `409` instead of publishing the item again.
  分享設定可以指定現有的分享代號。已經關掉或換過的分享，晚到的舊請求會收到 `409`，不會再把文章公開一次。
- When the top of the screen is a short line (the end of a paragraph or a heading), the reading position and the audio sentence are saved at that line instead of the next paragraph, and reopening no longer slides down after the layout settles. Applies to scrolling and single-column paging; the saved format is unchanged, so existing positions still open.
  畫面最上面是短行（段尾或小標題）時，閱讀進度和聲音句子記在那一行，不再記成下一段；重開排好版後也不會再往下滑。上下捲動與單欄翻頁都適用；存的格式不變，舊進度照樣能開。
- Bilingual articles showing only one language no longer save the position on the hidden language when scrolling, which made reopening jump far back.
  中英對照只顯示一種語言時，上下捲動不再把進度存到藏起來的那種語言，重開不會再跳很遠。

## 0.11.0 - 2026-12-18

### Features ／ 功能
- Publication dates: shelf cards (list and cover wall), the reader's table of contents and shared pages show when an article was published (`2020-11-22`) or the year an ebook came out (`2015 年`). Articles use `published_at`/`published` in front matter; audio articles use the sidecar's `pubdate_iso`; ebooks use the OPF `dc:date` (original publication first, then publication, then the first valid one), shown to the year only. Items paired with an audio article (podcast or column episodes) use the audio's date. Obviously fake dates (before 1400 or in the future) are dropped; nothing is shown when there is no date. The date an item was added, catalog numbers, the default order and `tandem new` are unchanged.
  顯示發表／出版日期：書櫃卡片（清單與封面牆）、閱讀頁目錄、分享頁顯示文章的發表日（`2020-11-22`）或電子書的出版年（`2015 年`）。文章用前置欄位 `published_at`／`published`；有聲文章用說明檔的 `pubdate_iso`；電子書用 OPF 的 `dc:date`（初版日優先，其次出版日，再其次第一個有效的），只顯示到年。配了有聲文章（podcast、專欄音檔）的作品以音檔日期為準。明顯的假日期（早於 1400 年或晚於今天）會丟掉；沒有日期就不顯示。加入時間、書號、預設排序與 `tandem new` 都不變。
- The shelf can be sorted by publication date (newest first, undated last; ties by date added). The button next to the search box switches between 最近加入 and 發表日, and the choice is remembered on this device.
  書櫃可以照發表日排（新的在前、沒日期的排最後；同一天再照加入時間）。搜尋框旁的按鈕在「最近加入」與「發表日」之間切換，這台裝置會記住。
- Existing items are re-read once after upgrading so their dates appear.
  升級後既有項目會重讀一次，日期才會出現。

## 0.10.0 - 2026-12-16

### Features ／ 功能
- Share an article or an ebook with a link. Set `publicBase:` in `tandem.yaml`, then turn on the share switch in the display panel. Anyone with the link opens `/s/<code>` without signing in and gets the Tandem reader in read-only guest mode: text only, no audio, optionally with your highlights and notes. Visitors cannot highlight and nothing they do is saved. Turning sharing off (in the reader or in Settings, which lists every shared item) makes the link stop working.
  文章和電子書都能用網址分享。在 `tandem.yaml` 設 `publicBase:`，再到「顯示」打開分享開關。拿到網址的人免登入打開 `/s/<碼>`，看到唯讀的訪客版閱讀器：只有文字、沒有聲音，可選擇帶上你的畫線和備註。訪客不能畫線，做什麼都不會存。在閱讀器或設定頁（列出所有分享中的項目）關掉分享，網址就失效。
- Shared copies drop personal links: newsletter links from domains listed in `shareStripDomains:` (unsubscribe, view in browser), personal tracking links, and the greeting line at the top of newsletters. Only this item's own pictures are served; ebooks are sent through an allow-list filter.
  分享出去的版本會拿掉個人連結：`shareStripDomains:` 列出網域的電子報連結（退訂、在瀏覽器開啟）、帶個人追蹤碼的連結，以及電子報開頭的稱呼。只送這一篇自己的圖片；電子書內容過白名單才送出。
- Link previews: pasting a share link into LINE, Facebook, X, Discord, Telegram, Slack and similar apps shows a card with the title and author (「標題｜作者」), a description from the opening text, and the first picture or the book cover. `robots.txt` lets only preview bots read `/s/`; pages are marked not to be indexed.
  連結預覽：分享網址貼到 LINE、Facebook、X、Discord、Telegram、Slack 等，會出現卡片：標題帶作者（「標題｜作者」）、開頭文字做的描述、第一張圖或書封。`robots.txt` 只讓預覽程式讀 `/s/`，頁面也標明不收錄。
- Groundwork for the native iOS app: the app can play audio natively, gets permission to save reading position, and checks the offline copy's version.
  為原生 iOS App 鋪路：App 可以用原生播放、取得寫入閱讀進度的權限、檢查離線副本的版本。

### Fixes ／ 修正
- In the iOS app, the download button shows 下載中 N% ("Downloading N%") and is disabled while an audio file downloads, including automatic retries.
  iOS App 下載音檔時（含系統自動重試），按鈕顯示「下載中 N%」並停用。
- Reading position is no longer overwritten before a chapter finishes opening; a usable offline copy is kept, and an empty download list no longer breaks the offline page.
  章節還沒打開前不再覆寫閱讀進度；可用的離線副本會保留，下載清單是空的也不會出錯。
- After erasing a highlight, the page redraws once more on the next frame, so the erased highlight does not stay on screen.
  擦掉畫線後下一個畫面再重畫一次，畫線不會殘留在畫面上。
- `.avif` pictures are served as `image/avif`.
  `.avif` 圖片回傳正確的類型 `image/avif`。

## 0.9.1 - 2026-12-13

### Fixes ／ 修正
- 畫線 ("Highlight") and 寫備註 ("Add note") work when the browser clears the text selection while the button is being pressed, as Safari on Apple Vision Pro (look and pinch) and some iOS versions do. The selection that just disappeared is kept for a moment, so the toolbar stays and the button still gets it. If no selection can be found, a message now says so instead of nothing happening.
  瀏覽器在按按鈕的過程中把選取清掉時（Apple Vision Pro 的 Safari「看＋捏」、部分 iOS 版本會這樣），「畫線」「寫備註」也能成功。剛消失的選取會先留一下，工具列不會跟著消失，按鈕拿得到它。真的抓不到選取時會跳提示，不再默默沒反應。

## 0.9.0 - 2026-12-12

### Features ／ 功能
- Tandem now controls the page by default. On a book's outermost element (`html`, `body`, `:root`) only writing direction, font family, alignment, indent, line and page breaking, and CSS variables are applied; its margins, padding, width, background, text colour, font size, line height and `color-scheme` are not. Inside the book, font sizes and line heights fixed in absolute units (`px`, `pt` and so on) are not applied either, so the font-size setting reaches every paragraph. Everything else in the book's stylesheet (pictures, tables, quotes, poem indents) is kept.
  Tandem 預設接管版面。書最外層（`html`、`body`、`:root`）只套直排方向、字型、對齊、縮排、斷行與換頁、CSS 變數；整頁留白、寬度、底色、文字色、字級、行高與 `color-scheme` 不套。書裡面用固定單位（`px`、`pt` 等）寫死的字級和行高也不套，調字級時每一段都會跟著變。書的其他樣式（圖片、表格、引文、詩的縮排）照舊。
- The view panel's 原書底色 ("Book background") option becomes 原書樣式 ("Book style"): Tandem (default) or 照書本 ("As the book"), which applies all of the above exactly as the book wrote them. A previous 照書本 choice for the background carries over.
  外觀設定的「原書底色」改成「原書樣式」：Tandem（預設）或「照書本」；照書本會把上面這些全部照書本原樣套回。之前選過「原書底色：照書本」的會沿用。

## 0.8.5 - 2026-12-12

### Fixes ／ 修正
- A book's own outermost `color-scheme` and page background (on `html`, `body` or `:root`) no longer override the reader theme. Books made with pandoc 3.11 or later carry `color-scheme: light dark` and a `light-dark()` dark-grey background, which painted a grey block behind the text whenever the phone was in dark mode, whatever theme Tandem used. Backgrounds of inner elements are kept.
  書最外層（`html`、`body`、`:root`）自己設的 `color-scheme` 和整頁底色，不再蓋過閱讀器主題。pandoc 3.11 以後做的書帶 `color-scheme: light dark` 和 `light-dark()` 深灰底，手機一進深色模式，內文後面就多一塊灰底，跟 Tandem 選哪個主題無關。內層元素的底色照舊保留。

### Features ／ 功能
- New 原書底色 ("Book background") option in the view panel: 照書本 ("As the book") applies the book's outermost `color-scheme` and background again; 關掉 ("Off", the default) follows the reader theme.
  外觀設定新增「原書底色」：選「照書本」會套回書最外層的 `color-scheme` 與底色；「關掉」（預設）照閱讀器主題。

## 0.8.4 - 2026-12-08

### Features ／ 功能
- New optional `pairEditors` list in `tandem.yaml`: only the listed users can change audio–text pairings; everyone else sees the 配對 ("pairing") page without the edit buttons, and the server refuses their changes. Without the setting everyone can still change pairings.
  `tandem.yaml` 新增選用的 `pairEditors`：只有名單上的使用者能改有聲書與原文的配對；其他人打開「配對」頁看不到修改按鈕，伺服器也會擋下修改。沒設的話照舊每個人都能改。

## 0.8.3 - 2026-12-08

### Fixes ／ 修正
- Articles with audio now honour the 單欄 ("single column") layout: the text turns page by page instead of scrolling, and while the audio plays the page turns to the sentence being read. Before, audio articles always scrolled even with 單欄 selected. Two columns stay for books without audio.
  有聲文章也照「單欄」排列一頁一頁翻，不會再上下捲；播放時會翻到正在唸的那一句。以前有聲文章選了單欄還是上下捲。雙欄仍只給沒有聲音的書。

## 0.8.2 - 2026-12-08

### Features ／ 功能
- Settings has a new 版本 ("Version") section showing the app version and build code, a 檢查更新 ("Check for updates") button and a 強制重新載入 ("Force reload") button. Updating clears only the cached app shell and reloads; saved books, audio, reading positions and settings are kept. If the server cannot be reached, nothing is cleared, so the app still opens offline.
  設定頁新增「版本」一段：顯示版本號與打包代號，並有「檢查更新」和「強制重新載入」兩顆按鈕。更新只清掉手機裡存的網站外殼再重新載入，存到手機的書、音檔、閱讀進度和設定都保留；連不上伺服器時什麼都不清，離線照樣打得開。
- When the app comes back to the foreground it checks for a new build (at most every 10 minutes) and shows 有新版，按這裡更新 ("New version, tap to update") at the top. This matters most for the iPhone home-screen app, which often resumes without reloading and so kept showing the old version.
  回到前景時會檢查有沒有新版（最多每 10 分鐘一次），有就在上方顯示「有新版，按這裡更新」。這主要是給 iPhone 主畫面 app：它切回來常常只是恢復、不會重新載入，所以會一直停在舊版。

## 0.8.1 - 2026-12-08

### Fixes ／ 修正
- The zoom toolbar under an enlarged picture is readable in the night, ink and navy themes. Its text used the page colour, which in those themes is almost the same dark brown as the toolbar.
  放大圖片時下方的縮放工具列，在夜間、墨色、海軍主題也看得清楚。原本字用的是頁面底色，在這幾種主題跟工具列幾乎同樣深。

## 0.8.0 - 2026-12-08

### Features ／ 功能
- Highlights and notes follow a book when its file is replaced with a new version under the same name (for example a daily issue that grows during the day). Each highlight is checked against the new text: if the passage is still there it stays in place, if it moved it is found again, and if it can no longer be found it is listed under 找不到原位 ("original spot not found") in the book's highlights, with its quote and note kept. Nothing is copied or deleted; editing or erasing a carried-over highlight changes the original one.
  同檔名換成新版的書（例如一天內會變長的日報），畫線和備註會跟著接到新版。每條畫線都會對照新版的文字：原文還在就留在原位，換了位置就重新找到，找不到就列在畫線清單的「找不到原位」，引文和備註都保留。不會複製或刪除資料；在新版上改備註或擦掉，改的就是原本那一條。
- Very short highlights, audiobook transcripts and chapters whose layout the server cannot read unambiguously are not guessed: their highlights are listed as 找不到原位 instead of being placed on the wrong words.
  很短的畫線、有聲書逐字稿，以及伺服器無法確定版面的章節不會亂猜位置，畫線會列為「找不到原位」，不會畫到錯的字。

### Fixes ／ 修正
- A highlight that spans a footnote marker no longer stores the footnote number in its quote.
  跨過註腳的畫線，引文不再夾帶註腳編號。
- Books saved for offline reading keep showing their highlights after this update, even before they are opened online again.
  存到手機的書在這次更新後，就算還沒連網打開過，離線時畫線也照常顯示。
- A highlight on a book that has left the library can still have its note edited.
  已經不在書庫的書，畫線的備註仍然可以修改。

## 0.7.1 - 2026-12-08

### Fixes ／ 修正
- Replacing a book file with new content under the same name is picked up on the next rescan. Before, the server kept recently read books open, and on a network share (SMB) an open file keeps showing its old contents, so the rescan read old or mixed data. A rescan now closes every cached book first and waits a moment (3 s by default, `TANDEM_SMB_CACHE_SETTLE_MS`) before listing files; reading pauses for that moment.
  同檔名換成新內容的書，下次重掃會讀到新版。以前伺服器會讓最近讀過的書一直開著，放在網路磁碟（SMB）上的檔案開著時會一直看到舊內容，重掃就讀到舊的或新舊混雜的資料。現在重掃前先關掉所有暫存的書，等一下（預設 3 秒，可用 `TANDEM_SMB_CACHE_SETTLE_MS` 調整）再列檔；這段時間讀書會稍等。
- A book that fails to scan stays on the shelf instead of disappearing, and is read again on the next rescan.
  掃描失敗的書會留在書櫃上，不會消失，下次重掃再讀一次。
- A read error inside a book, a file that will not close, or an audiobook whose subtitles cannot be read no longer stalls or aborts the whole rescan.
  書裡某段讀取出錯、某個檔關不掉、或某本有聲書的字幕讀不到，都不會再讓整次重掃卡住或中斷。

## 0.7.0 - 2026-12-08

### Features ／ 功能
- The shelf shows covers: a small cover on each row and on the "continue" cards, or switch to a cover grid with the button next to settings. Each device remembers its choice.
  書櫃顯示封面：清單每一列和「繼續」卡片都有小封面，也可以用設定旁邊的按鈕切換成封面牆。每台裝置各自記住選擇。
- Articles without a cover can show their source's logo: map an author or category to an image with `sourceCovers:` in `tandem.yaml`. Otherwise the cover falls back to the paired audiobook's.
  沒有封面的文章可以顯示來源的標誌：在 `tandem.yaml` 的 `sourceCovers:` 把作者或分類對到一張圖。沒有自己封面時會先用配對有聲書的封面。

### Fixes ／ 修正
- Two-column view: the last page of a chapter is no longer shifted about 22 px to the right in Chromium browsers (it showed an extra column rule on the left and text touching the right edge). A chapter that ends on an odd column gets an empty column so the last page is a full spread.
  雙欄：在 Chromium 核心的瀏覽器，章尾最後一頁不再往右偏約 22 點（左邊多露一條欄線、右欄字貼到卡片邊）。章尾欄數是單數時補一欄空白，最後一頁也是完整兩欄。
- The image viewer says 整張看 (fit), 放大看 (zoomed in) or 縮小看 (zoomed out) instead of a percentage, which meant different things on phones and computers.
  圖片檢視改寫「整張看」「放大看」「縮小看」，不再顯示百分比（手機和電腦上的 100% 意思不一樣）。
- In paged layouts, the left and right thirds of the screen always turn the page, even over a chart; an image opens only when tapped in the middle.
  翻頁模式下，螢幕左右三成一律是翻頁，壓在圖表上也一樣；只有點中間才會打開圖片。
- Note editor: Esc closes it, Cmd/Ctrl+Enter saves, and the buttons are easier to tap.
  備註框：按 Esc 關閉、Cmd／Ctrl 加 Enter 存檔，按鈕加大比較好按。
- Table of contents: the current sub-section uses the same red marker as the current chapter and is scrolled into the middle of the list; rows are taller.
  目錄：正在讀的小節改用跟章節一樣的紅色記號，打開時捲到清單中間；每一列加高。
- Image viewer: the toolbar uses the cassette colours and sits at the bottom on phones; the backdrop hides the text behind it.
  圖片檢視：工具列改成卡帶配色，手機上移到下方；背景加深，後面的內文不會透出來。
- On phones, scroll view no longer slides sideways, and the note marker is easier to tap.
  手機的捲動模式不會再左右滑動，「註」小按鈕也比較好按。

## 0.6.1 - 2026-12-07

### Fixes ／ 修正
- Two-column view reaches the last page. With an odd number of columns the last page is half a page short, and Next stopped one page early in Chromium browsers, so the last column never showed and progress stuck around 80%. Reopening the book or resizing the window also landed one page early.
  雙欄可以翻到最後一頁了。欄數是單數時最後一頁只有半頁，在 Chromium 核心的瀏覽器按「下一頁」會停在倒數第二頁，最後一欄看不到、進度卡在八成左右。重新打開或調整視窗大小也會退回前一頁。
- A tab or phone left open at an older spot no longer overwrites newer progress when it is hidden or closed: it saves only if you read in it since its last save. When it comes back to the foreground it jumps to the newer position instead.
  停在舊位置的分頁或手機，切走或關掉時不會再蓋掉別處比較新的進度：上次存檔後有在它上面讀過才存。它回到前景時會跳到比較新的位置。
- Reopening an article with audio goes back to the exact place you were reading, not the start of the sentence being read aloud, which can be several pages earlier.
  有聲音的文章重新打開時，回到你讀到的那個字，不再退回正在唸的那一句的開頭（長句可能從好幾頁前就開始）。
- On iPhone, a new highlight shows its yellow right away instead of after tapping somewhere else.
  iPhone 上畫線後，黃色底色馬上出現，不用再點別的地方。
- In Markdown articles only double tildes make strikethrough, so ranges written with a single ~ (like +2~2.5%) are no longer struck out.
  Markdown 文章只有兩個波浪號才是刪除線，用單個 ~ 寫的範圍（像 +2~2.5%）不會再被劃掉。

## 0.6.0 - 2026-12-07

### Features ／ 功能
- The image viewer has zoom-out and zoom-in buttons that change the size by 25% per press, with the current percentage shown between them; the + and - keys work too. Tapping the image switches between fit-to-screen and about twice that. Before, it only switched to the image's own size, so a small image that already fit the screen did not change at all.
  圖片檢視加了縮小鏡和放大鏡按鈕，每按一次縮放 25%，中間顯示目前比例；鍵盤的 + 和 - 也可以。點圖片本身會在「螢幕大小」和「約兩倍」之間切換。以前只會切到圖片原本的大小，本來就放得進螢幕的小圖點了完全沒變化。

### Fixes ／ 修正
- The quote at the top of the note editor is highlighted on every line, not just the last one.
  備註框上方的引文每一行都畫上螢光筆，不再只有最後一行。

## 0.5.0 - 2026-12-07

### Features ／ 功能
- The table of contents lists sub-sections (from the book's own navigation) and marks the one you are reading. Older books are re-read once to pick them up.
  目錄列出小節（取自書本自己的導覽），並標出正在讀的那一節。舊書會自動重讀一次補上小節。
- Markdown articles get sub-sections in the table of contents too, taken from their headings.
  Markdown 文章的目錄也有小節，取自文章裡的標題。
- Tap any image in a book or article to view it enlarged; tap again or press Esc to close.
  電子書或文章裡的圖片，點一下就能放大看；再點一下或按 Esc 關閉。
- Page turns animate in a fixed 200 ms instead of the browser's own smooth scroll, which was slow in two-column view.
  翻頁動畫固定 0.2 秒，不再用瀏覽器自己的平滑捲動（雙欄時很慢）。

### Fixes ／ 修正
- On iPhone, text selection now shows its range and handles in a paragraph that started on an earlier page. Single-column paging on phones no longer uses CSS columns: it turns by whole lines, never cuts a line in half, keeps the card's margins, and slides the new page in from the side. Two-column paging is unchanged.
  iPhone 上，從上一頁延續過來的段落，現在長按會正常畫出選取範圍和把手。手機的單欄翻頁不再切成一欄一欄：一次翻整行、不切半行、卡片上下留白不變，新頁從旁邊滑進來。電腦的雙欄翻頁不變。
- Jumping to a sub-section or an in-book link lands on a whole page in two-column view.
  雙欄時跳到小節或書內連結，會停在完整的一頁上。
- The previous-chapter key works on chapters that fit on one screen.
  一頁就放得下的章節，按「上一章」的鍵現在有反應。
- Heading anchors keep Chinese characters, so headings of the same length no longer collide.
  標題錨點保留中文字，長度一樣的中文標題不會再撞名。
- Markdown HTML is sanitized as the very last step, so markup inside attribute values can no longer slip through.
  Markdown 轉出的網頁內容改成最後一步才清理，屬性值裡夾帶的標籤不會再漏過。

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
