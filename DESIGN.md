---
name: 並讀 Tandem
description: 一本書是一捲卡帶：J 卡（文字）與磁帶（聲音）並排轉動的自架讀聽 app
colors:
  tape: "#2a1c15"
  tape-2: "#3a2a21"
  tape-line: "#8e705d"
  tape-ink: "#d8c9bd"
  tape-dim: "#b3a194"
  reel-brown: "#5a3b2c"
  red: "#e4572e"
  red-key: "#c8461f"
  yellow: "#f2b705"
  blue: "#1d5fa8"
  card: "#ffffff"
  ink: "#1a1a1a"
  ink-2: "#4d4d4d"
  ink-3: "#6e6e6e"
  rule: "#e6e0db"
  now-bg: "rgba(228, 87, 46, 0.16)"
  mark-bg: "rgba(242, 183, 5, 0.42)"
typography:
  display:
    fontFamily: "PingFang TC, Noto Sans TC, Microsoft JhengHei, -apple-system, system-ui, sans-serif"
    fontSize: "24px"
    fontWeight: 700
    letterSpacing: "0.06em"
  headline:
    fontFamily: "PingFang TC, Noto Sans TC, Microsoft JhengHei, -apple-system, system-ui, sans-serif"
    fontSize: "22px"
    fontWeight: 700
  title:
    fontFamily: "PingFang TC, Noto Sans TC, Microsoft JhengHei, -apple-system, system-ui, sans-serif"
    fontSize: "17px"
    fontWeight: 700
    lineHeight: 1.4
  body:
    fontFamily: "PingFang TC, Noto Sans TC, Microsoft JhengHei, -apple-system, system-ui, sans-serif"
    fontSize: "17px"
    fontWeight: 400
    lineHeight: 1.85
  label:
    fontFamily: "PingFang TC, Noto Sans TC, Microsoft JhengHei, -apple-system, system-ui, sans-serif"
    fontSize: "15px"
    fontWeight: 400
  caption:
    fontFamily: "PingFang TC, Noto Sans TC, Microsoft JhengHei, -apple-system, system-ui, sans-serif"
    fontSize: "12px"
    fontWeight: 400
  numeral:
    fontFamily: "Barlow Condensed, Arial Narrow, sans-serif"
    fontSize: "15px"
    fontWeight: 700
    letterSpacing: "0.06em"
    fontFeature: "tnum"
  numeral-key:
    fontFamily: "Barlow Condensed, Arial Narrow, sans-serif"
    fontSize: "17px"
    fontWeight: 700
    letterSpacing: "0.06em"
    fontFeature: "tnum"
  reading-serif:
    fontFamily: "Songti TC, Noto Serif TC, PMingLiU, serif"
    fontSize: "17px"
    fontWeight: 400
    lineHeight: 1.85
rounded:
  none: "0px"
spacing:
  card-inset: "8px"
  gutter: "16px"
  row: "18px"
  pad-narrow: "14px"
  pad-normal: "22px"
  pad-wide: "40px"
  touch: "44px"
  measure-narrow: "32em"
  measure-normal: "40em"
  measure-wide: "50em"
components:
  key-play:
    backgroundColor: "{colors.red}"
    textColor: "{colors.card}"
    rounded: "{rounded.none}"
    height: "44px"
  key-transport:
    backgroundColor: "{colors.tape}"
    textColor: "{colors.card}"
    rounded: "{rounded.none}"
    height: "44px"
  segment:
    backgroundColor: "{colors.card}"
    textColor: "{colors.ink}"
    rounded: "{rounded.none}"
    padding: "6px 12px"
    height: "44px"
  segment-on:
    backgroundColor: "{colors.ink}"
    textColor: "{colors.card}"
  button-outline:
    backgroundColor: "{colors.card}"
    textColor: "{colors.ink}"
    rounded: "{rounded.none}"
    padding: "7px 12px"
  button-note-save:
    backgroundColor: "{colors.blue}"
    textColor: "{colors.card}"
    rounded: "{rounded.none}"
    padding: "9px 14px"
  toggle:
    backgroundColor: "{colors.card}"
    rounded: "{rounded.none}"
    width: "46px"
    height: "28px"
  toggle-on:
    backgroundColor: "{colors.ink}"
  counter-digit:
    backgroundColor: "{colors.card}"
    textColor: "{colors.tape}"
    typography: "{typography.numeral}"
    width: "15px"
  jcard:
    backgroundColor: "{colors.card}"
    textColor: "{colors.ink}"
    rounded: "{rounded.none}"
    padding: "16px 12px 12px"
  shelf-spine:
    backgroundColor: "{colors.tape-2}"
    textColor: "{colors.card}"
    rounded: "{rounded.none}"
    padding: "10px 12px 9px"
  float-chip:
    backgroundColor: "{colors.tape}"
    textColor: "{colors.card}"
    rounded: "{rounded.none}"
    padding: "9px 13px"
  note-pin:
    backgroundColor: "{colors.blue}"
    textColor: "{colors.card}"
    typography: "{typography.numeral}"
    padding: "3px 5px"
---

# Design System: 並讀 Tandem

## Overview

**Creative North Star: "雙卡座"**

並讀把一本書做成一捲七〇年代的卡式錄音帶：上面是 J 卡書背（書號、書名、A／B 面、四位數計數器），中間是一張白色 J 卡內頁承載原排版內文，下面是磁帶座（兩個捲盤、時間、三顆按鍵）。外框是磁帶氧化層的深褐黑，全力表現；內文卡是安靜的閱讀區，介面退到後面。所有面都是平塗硬邊：沒有圓角、沒有漸層、沒有陰影，形狀靠 1.5px 粗線與 6px 色條撐起來。

顏色的工作是分工，不是裝飾。三個卡帶色各有一件事：橘紅＝正在唸、黃＝畫線、藍＝備註與章號。書號、進度、計數器這類「資料」一律用中性色，讓三色保有意思。狀態（播放、暫停、背景暫停、準備中、離線、沒網路、讀不到）各有一個名字和一個形狀記號，不靠顏色，所以電子紙純黑白下照樣讀得出來。

整套系統要能換五個主題（卡帶、牛皮紙、夜間、墨黑、藍帶）和一個電子紙模式而不失去身分：外框與內文卡一起換色，三色的分工、形狀語言、記號全部不變。拒絕的樣子：米白紙＋襯線字的電子書 app、大封面＋播放鍵的 podcast 播放器。

**Key Characteristics:**
- 三段式雙卡座：J 卡書背／白色內文卡／磁帶座，內文卡左右各留 8px 讓深褐外框露出來。
- 全站零圓角、零陰影、零漸層填色；圓形只給捲盤和狀態記號。
- 窄體數字（Barlow Condensed）只給書號、計數器、章號、時間；其他一律中文黑體。
- 三色分工固定，換主題不換分工。
- 狀態靠形狀與文字，電子紙下不動畫、不漸變、只剩黑白。

## Colors

磁帶深褐的外框、三個平塗卡帶色、一張白色 J 卡內頁；三色只做分工，不做裝飾。

### Primary
- **抽繩橘紅**（red）：正在唸的段落（左側 4px 跳格標籤＋淡橘底色 now-bg）、閱讀器播放鍵、書櫃迷你播放器的播放鍵、目錄裡目前這一章的底色。畫面上唯一的實心橘紅塊永遠是播放鍵。

### Secondary
- **鉻黃**（yellow）：畫線。畫線的底色 mark-bg、清單裡引文的半截螢光筆底、選字時的 ::selection、浮動工具列「畫線」鍵的邊框。外框上的鍵盤焦點框也用黃（深褐上唯一看得清的亮色），內文卡內焦點框改用藍。

### Tertiary
- **卡帶藍**（blue）：備註與章號。備註文字的 2px 藍底線、內文右緣的「註」小標籤、畫線清單裡的備註文字與章號、目錄章號、「存備註」鍵、章末的上一章／下一章、內文連結。目錄／畫線／顯示抽屜與備註編輯器的 6px 藍邊、抽屜頁籤的選中底線，是章號與備註的延伸。深色主題會把藍提亮（夜間、墨黑 #6aa2e6，藍帶 #7fb2f0）以維持對比。

### Neutral
- **磁帶深褐**（tape）：整個外框、頁面底色、浮動提示片的底、theme-color。
- **磁帶深褐二**（tape-2）：書櫃上每一本書背列的底色。
- **磁帶線**（tape-line）：外框上的 1.5px 線（磁帶窗、按鍵、搜尋框、橫幅）、書背左側 6px 色塊、捲盤之間的磁帶、捲軸滑塊、迷你播放器頂邊。
- **磁帶字**（tape-ink）：外框上的主要中性字：書號、閱讀進度百分比、進度條填色、返回鍵與頁首圖示、已存手機標籤的實心底。
- **磁帶淡字**（tape-dim）：外框上的次要字：作者／章名、磁帶窗標籤、時間的總長、分類頁籤未選中、搜尋框提示字。
- **捲盤褐**（reel-brown）：磁帶窗兩個捲盤的盤面（3px 白邊、白色輪轂），也是標誌裡的頁面文字行顏色。
- **J 卡白**（card）：內文卡、設定與配對頁、繼續卡片、抽屜、迷你播放器；外框上的主要白字（書名、時間目前值、按鍵字）也用純白。
- **墨字三階**（ink／ink-2／ink-3）：內文、次要說明、最淡的提示與英文對照段（縮成 0.86em 變灰）。
- **細線**（rule）：內文卡上的分隔線、選項列底線、雙欄欄線、對照引文左線。

### 主題
五個主題只換外框與內文卡，三色分工不變（色值見 sidecar `extensions.themes`）：卡帶（白卡＋深褐框，淺色預設）、牛皮紙（#f3e9d2 卡＋#3b2a1e 框）、夜間（#1d1612 卡＋#120c09 框，深色預設）、墨黑（純黑卡與框）、藍帶（#132235 卡＋#0c1624 框，連 tape-ink／tape-dim 都改成藍灰）。深色主題下書本寫死的字色一律蓋成主題字色、圖片降到 85% 亮度。電子紙模式把所有色都壓成黑／白：三色、now-bg、mark-bg 變透明，正在唸改 3px 黑底線、畫線改 1.5px 黑虛線底線、播放鍵改白底黑字。

### Named Rules
**三色分工規則。** 橘紅只給正在唸與播放鍵，黃只給畫線，藍只給備註與章號。任何新介面要用三色之一，先問它是不是這三件事之一；不是就用中性色。

**三色條只在頂端規則。** 紅黃藍三色條只出現在：書櫃與閱讀器的頂端書背（6px；閱讀器每本書依指紋輪轉順序）、書櫃「繼續」卡片頂端（5px）、設定／配對頁標頭底邊（6px）。其他地方不加三色條。

**卡帶符號都要帶資訊規則。** 卡帶上的符號不只是裝飾，每個都回答一個讀者會問的問題：書號 TND-001 起＝第幾本進書庫（伺服器照入庫先後編，編過不變）；A／B 面＝前半本／後半本，過一半翻面；計數器＝還要多久（「還要 05:02」＝5 小時 2 分；有聲書照聲音剩下的長度，沒聲音的照字數估，中文每分鐘約 500 字）。狀態名用白話：可播放、準備中，不用「待命」「捲帶中」這類要懂錄音帶才懂的詞。

**書號與進度中性規則。** 書號 TND-xxx、閱讀百分比、進度條、計數器一律用中性色（外框上 tape-ink／tape-dim、白卡上 ink／ink-3，計數器是白底深褐字的數字牌），絕不染三色。

## Typography

**Display Font:** PingFang TC（後援 Noto Sans TC、微軟正黑體、系統黑體）
**Body Font:** 同上；內文可由使用者切成明體（Songti TC／Noto Serif TC／新細明體）或「照書本」
**Label/Mono Font:** Barlow Condensed 500／700（後援 Arial Narrow），等寬數字、字距 0.06em

**Character:** 中文黑體負責所有字；窄體只做卡帶上會「印號碼」的地方，像錄音帶側標的計數器與目錄編號。

### Hierarchy
- **Display**（700，24px，字距 0.06em）：書櫃頁首的「並讀」字標，旁邊配窄體 TANDEM 品牌名（15px，字距 0.3em，tape-dim）。
- **Headline**（700，22px）：設定、配對頁的頁標題。
- **Title**（700，17px／行高 1.4）：閱讀器書背上的書名、書櫃書背列書名（16px）、繼續卡片書名（15px，兩行截斷）。
- **Body**（400，預設 17px／行高 1.85，使用者可調 13–28px、1.3–2.4）：內文卡。欄寬上限預設 40em（窄 32em、寬 50em）。段距預設 0.85em，書內標題行高 1.35、balance 折行。
- **Label**（400–700，13–15px）：選項列、按鍵字、頁籤、清單。小字說明 12–12.5px。
- **Numeral**（Barlow Condensed 700，15px 為主；按鍵上 17px、計數器 16px、書櫃書號 14px、卡片書號 13px，tabular-nums）：書號、計數器、時間、章號、百分比、存檔進度。

### Named Rules
**窄體只印號碼規則。** Barlow Condensed 只用在數字與書號類編號，不拿來排中文標題或說明句。

**照書本靠左規則。** 對齊設定為「照書本」時，內文欄窄於 34em（以內文卡的容器寬度判斷）就把段落改成靠左，避免中文兩端對齊在手機窄欄裡把字距拉開；雙欄排列與電子紙模式不受這條影響。使用者明確選「兩端對齊」時照選擇。

## Layout

閱讀器是四列格線：書背（自動高）／內文卡（填滿）／翻頁列（電子紙或非捲動排列時才出現）／磁帶座（自動高），整頁 100dvh、不捲動外框，只捲內文卡。內文卡左右各內縮 8px 讓外框露出；卡內左右留白預設 22px（窄 14px、寬 40px）。書背與磁帶座的內容分別置中在 760px 與 560px 以內。

寬度 1080px 以上，閱讀器右側固定一條 340px 的抽屜欄（目錄／畫線／顯示），抽屜改用左側 6px 藍邊；較窄時（手機，或寬螢幕收起側欄）抽屜從右側滑出，全高、寬 min(88vw, 360px)、左邊 6px 藍，後面蓋一層 40% 黑的遮罩，點遮罩就關（電子紙模式遮罩透明）。內文卡寬度 820px 以上、橫排、非圖片書時才能切雙欄：兩欄、欄距 56px、1px 細線欄線、橫向翻頁。直排時整張內文卡改成 vertical-rl、由右往左捲。

書櫃最寬 880px，頁首 sticky；繼續卡片用 auto-fill、最小 160px 的格線、間距 10px；書背列間隔 6px。設定與配對頁是最寬 760px 的白卡整頁，左右 16px。外框頁面左右邊距 16px，抽屜與清單列左右 18px。浮動提示片固定在磁帶座上方（距底 184px）。

### Named Rules
**44 規則。** 所有可點的東西觸控範圍至少 44 × 44px。視覺上小的元件（例如內文右緣的「註」標籤）用不可見的延伸區把點擊範圍補到 44px。

## Elevation & Depth

完全平面。沒有任何 box-shadow 陰影、沒有漸層填色、沒有模糊；深度只靠「外框深褐 vs. 白卡」的明暗對比和 1.5px 粗線。浮在內容上的東西（抽屜、備註編輯器、迷你播放器、浮動提示片）一樣不加陰影，靠 5–6px 的實心頂邊（藍或磁帶線）或深褐底與內容分開。程式裡出現的 box-shadow 與 linear-gradient 只用來畫形狀（播放中記號的第二顆捲盤、半圓、斜線、螢光筆半截底、三色條），不是光影。

### Named Rules
**平塗規則。** 新面板要分層，用實心色邊或明暗換底，不用陰影。

## Shapes

零圓角是全站預設：按鍵、卡片、輸入框、開關、分段鈕、標籤、抽屜全部是直角。圓形只留給兩種東西：磁帶窗的捲盤（捲盤褐盤面、3px 白邊、三齒白輪轂，大小 26–48px 隨已讀／剩下比例變化）與狀態記號。線一律 1.5px（細分隔 1px、選中主題 2.5px）；色條 5–6px；選中頁籤是 3px 底線。

圖示是自繪的一套 24 格 SVG：2px 線寬、方頭、尖角，與外框硬邊一致，全部 currentColor。開關是自繪的方形撥桿（46 × 28px 方框、18px 方塊滑塊），關＝空框灰塊、開＝墨色實底白塊，深淺主題都分得出。

### 狀態記號
每個狀態一個 9px 的小記號＋中文名，全部用 currentColor，不像任何按鈕：
- **播放中**：兩個並排的實心小捲盤（6px 實心圓兩顆）。
- **暫停**：空心圓中間一點。
- **背景暫停**：左半實心的半圓。
- **準備中／存到手機**：虛線圓。
- **離線（已存手機）**：方框。
- **沒網路**：方框加一條斜線。
- **讀不到**：實心菱形。
- 其餘（可播放、閱讀中）：空心圓。

### Named Rules
**形狀先於顏色規則。** 狀態一定有形狀記號與文字；顏色永遠不是唯一線索。新狀態要從這組幾何（圓／方／菱形 × 實心／空心／虛線／半）裡挑一個沒被用過的組合。

## Components

### Buttons
硬邊、粗線、直接。
- **Shape:** 直角（0px），1.5px 邊框。
- **播放鍵：** 橘紅實心、白字、44px 高，在三鍵列裡佔 1.6 份寬；按下下沉 1px。電子紙下改白底黑字。
- **磁帶座按鍵（倒 15／快 30／上一章／目錄／下一章）：** 深褐底、1.5px 磁帶線框、白字 700、44px 高；數字用窄體 17px。
- **外框線框鈕（重試、再列 60 本）：** 透明底、磁帶線框、tape-ink 字。
- **白卡線框鈕（存下來、移除、重新整理）：** 透明底、1.5px 墨色框、14px 字、圖示 16px 在前。
- **存備註：** 藍實心白字，是備註編輯器裡唯一的實心鈕。
- **停用：** 透明度 45%。
- **Hover / Focus：** 外框上 2px 黃焦點框、內文卡內 2px 藍焦點框，偏移 2px。書背列 hover 時書名加底線。

### Segmented Controls
- **Style:** 1.5px 墨色外框連成一條，裡面每格 44px 高、6px 12px 內距。
- **State:** 選中＝墨色實底、卡片色字（深色主題自動反過來）。字級／行高步進器是「小／數字／大」三格，中間數字用窄體。

### Cards / Containers
- **內文卡：** J 卡白、直角、無邊無影，上 22px／下 40px 內距，左右用使用者留白。
- **繼續卡片：** 白卡、頂端 5px 三色條（依書輪轉）、窄體灰書號、兩行書名、「幾分鐘前」、4px 墨色進度條。
- **書櫃書背列：** tape-2 底、左側 6px 磁帶線色塊、窄體書號＋書名＋右側百分比（tape-ink），第二行作者與 1px 線框標籤（有聲、中英對照、簡體、圖片書；「已存手機」為 tape-ink 實底），有進度時底部 2px 磁帶進度條。
- **抽屜與備註編輯器：** 白卡、無陰影。備註編輯器頂邊 6px 藍；抽屜一律左邊 6px 藍（寬螢幕固定在右側，窄螢幕從右側滑出）。

### Inputs / Fields
- **Style:** 白卡上 1.5px 墨色框、直角、16px 字（避免 iPhone 放大）；書櫃搜尋框在外框上用 1.5px 磁帶線框、透明底、白字、tape-dim 提示字。
- **Focus:** 全域焦點框（外框黃、白卡藍）。
- **開關：** 見 Shapes 的方形撥桿。

### Navigation
- **書櫃分類頁籤：** 外框上橫向捲動，未選中 tape-dim、選中白字 700＋3px 白底線。
- **抽屜頁籤（目錄／畫線／顯示）：** 未選中 ink-3、選中 ink＋3px 藍底線；畫線數用窄體。
- **返回：** 44px 方形熱區、左箭頭圖示。
- **翻頁列：** 白卡上兩格 44px 高的「上一頁／下一頁」，1.5px 細線分隔；直排時方向對調。

### 雙卡座閱讀器（Signature）
- **J 卡書背：** 頂端 6px 三色條；第一行返回、窄體書號（tape-ink）、可點開目錄的書名、1.5px 白框「A 面」；第二行作者／章名（tape-dim）與四位數計數器（每位一塊白底深褐字的窄體數字牌，間距 2px）。
- **正在唸：** 段落鋪淡橘底色，左側一條 4px 橘紅標籤逐段跳格，用 0.36s 回彈曲線 cubic-bezier(0.34, 1.56, 0.64, 1) 微微超過再回正，不滑動捲過去。
- **畫線與備註：** 畫線＝黃底色，有備註再加 2px 藍底線，內文右緣出現窄體「註」藍標籤。
- **磁帶座：** 58px 高的磁帶窗（1.5px 磁帶線框），中央標「A 面 · 第 n／N 章」，左右兩個捲盤隨進度變大變小（0.6s），播放時輪轂反轉旋轉（左 2.4s、右 3.6s）；下方時間列：目前時間白、狀態記號＋名、總長 tape-dim；最下三鍵。
- **浮動提示片：** 深褐底、磁帶線框、白字 14px 的連排小片（「從這段開始唸」「回到正在唸的地方」「畫線／寫備註」），畫線鍵用黃框。
- **動態：** 電子紙、prefers-reduced-motion 與 update: slow 下全部動畫與過場關閉。

## Do's and Don'ts

### Do:
- **Do** 讓三色各守一件事：橘紅＝正在唸與播放鍵、黃＝畫線、藍＝備註與章號。
- **Do** 把三色條限制在閱讀器頂端書背、繼續卡片頂端、設定／配對頁標頭。
- **Do** 書號、進度、計數器一律用 tape-ink 這類中性色。
- **Do** 每個狀態給一個 currentColor 形狀記號加中文名：播放中＝兩個實心小捲盤、暫停＝空心圓加點、背景暫停＝半圓、準備中／存到手機＝虛線圓、離線＝方框、沒網路＝方框加斜線、讀不到＝實心菱形。
- **Do** 讓所有可點元件至少 44 × 44px，小標籤用隱形延伸區補足。
- **Do** 「照書本」對齊且內文欄窄於 34em 時改靠左；雙欄與電子紙不受影響。
- **Do** 用直角、1.5px 線、5–6px 實心色邊分層，深色主題把藍提亮。
- **Do** 新增主題時只換外框與內文卡的色值，三色分工、形狀、記號照舊，並確認電子紙下仍可辨。

### Don't:
- **Don't** 用英文眉標或小標（例如在中文標題上方加大寫英文小字）；分區標題直接寫中文。
- **Don't** 把三色用在書號、進度、計數器或裝飾上。
- **Don't** 加圓角、陰影、漸層填色或模糊；圓形只給捲盤和狀態記號。
- **Don't** 只靠顏色表達狀態。
- **Don't** 用窄體排中文或說明句。
- **Don't** 做成米白紙＋襯線字的電子書樣子，或大封面＋播放鍵的播放器樣子。
