---
version: 1
slug: "src-reader"
primary_target: "src/reader"
related_targets: []
---

# 閱讀器（Reader）

- 範圍：單本書／文章的閱讀與收聽畫面；手機主畫面網頁 app 為主，桌機瀏覽器也要能認真讀。模式：Read。
- 任務：邊聽邊看（底色跟段落）、只讀、點段落改唸、畫線與寫備註、切中英對照、離線讀與聽。
- 內容：EPUB／md 原排版（書的樣式只管內文欄）、有聲書逐段字幕、畫線與備註。
- 限制：內文欄要安靜好讀；外框可以全力表現。效能與離線規則見產品規劃第九之七、九之八節。
- 未定：桌機版的版面（側欄放什麼）、畫線與備註的操作手勢、給 Claude 的管道入口。

## Direction contract

THESIS: 一本書是一捲卡帶：J 卡（文字）與磁帶（聲音）並排轉動。拒絕「米白紙＋襯線字」的電子書樣子，也拒絕「大封面＋播放鍵」的播放器樣子。
OWN-WORLD: 外框是磁帶氧化層的深褐黑 #2a1c15；J 卡色條三色（橘紅 #e4572e、鉻黃 #f2b705、卡帶藍 #1d5fa8）平塗、無漸層無陰影；內文是一張白色 J 卡內頁 #ffffff。窄體無襯線數字（Barlow Condensed 類）只用在書號、計數器、章號；內文用 Noto Sans TC／系統黑體。唯一的橘紅只給正在唸的段落與播放鍵（raise：抽繩披風）。黃色只給畫線，藍色只給備註與章號。每本書有書號 TND-xxx（raise：唱片目錄編號）。
STORY: 讀者打開就知道自己在哪本書、哪一章、讀到哪（計數器），聽的時候看到橘紅段落一段一段往前跳；想停下來就畫線、寫備註；收起手機照樣聽。
FIRST VIEWPORT: 手機 390 寬。頂端 J 卡書背約 112px：三色條、書號、書名、A／B 面、作者與章、四位數計數器。中間白色內文卡（左右留 8px 讓深褐露出），章號（藍、窄體）＋章名＋小標＋內文 17px／行高 1.85。底部磁帶座約 172px：磁帶視窗兩個捲盤（左右大小＝已讀／剩下比例）、時間、三鍵（倒 15、暫停／播放、快 30），播放鍵是唯一的橘紅實心塊。
FORM: 雙卡座（J 卡＋磁帶窗），自有候選第 4 名；seed:4a77d193eedd2c1b。Signature interaction：底色逐段跳格，不滑動，跳到下一段微微超過再回正（raise：車站方向幕）；捲盤大小隨進度改變。狀態（播放、暫停、背景暫停、離線、下載中）各有名字與圖樣，不只靠顏色（raise：舞台天幕）。外框限五色平塗（raise：國家公園海報）。
FINISH: unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance
