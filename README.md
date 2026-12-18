# Tandem 並讀

Read an ebook and listen to its audiobook at the same time. Tandem shows the book in its original layout and highlights the passage being read aloud, in step with the audio. Self-hosted, works offline as a home-screen web app, and is happy on phones, desktops and e-ink readers.

一邊讀電子書、一邊聽同一本書的有聲版。Tandem 用書本原本的排版顯示，聲音唸到哪，畫面就把那一段標上底色。自己架在家裡的電腦上，可以加到手機主畫面離線用，手機、電腦、電子紙閱讀器都能看。

## Features ／ 功能

- **Read along** — EPUB in its own layout, sentence-level highlight that follows the audio (WebVTT cues aligned to the book text). Bilingual EPUBs can show both languages, source only, or translation only.
  **跟讀**：EPUB 原排版，聲音唸到哪就標到哪（用 VTT 字幕對齊書本文字）。中英對照書可切「對照／只中文／只英文」。
- **One position for reading and listening** — stop listening, keep reading, press play: it picks up from what is on screen. Progress syncs across devices.
  **讀和聽共用位置**：聽到一半改用讀的，按播放就從畫面上那段繼續；進度在各裝置之間同步。
- **Offline first** — the home-screen app opens straight from what is on the device (your last shelf, the book you were reading, its highlights) and swaps in fresh data when the server answers. The last ten articles or books you opened are kept automatically (text and images, not audio); save a book to keep it with its audio, byte-range requests for Safari included.
  **離線優先**：主畫面 app 一打開就先顯示手機裡已有的（上次的書櫃、正在讀的書、畫線），伺服器回應後再換成最新的。最近打開的 10 篇文章或書會自動留在手機（文字與圖片，不含聲音）；按「存下來」可以連聲音整本帶走（Safari 要求的分段讀音檔也處理好了）。
- **Highlights and notes**, per user. **畫線與備註**，每個人分開。
- **Ratings** — optional average ratings from Hardcover on the shelf (see [Book ratings](#book-ratings--書的評分)).

- **Publication dates** — the shelf and the table of contents show when an article was published or the year an ebook came out (front matter, audio sidecar, or OPF `dc:date`); the shelf can be sorted by it. **發表／出版日期**：書櫃與目錄顯示文章發表日、電子書出版年，書櫃可照發表日排。
  **評分**：可選擇在書櫃顯示 Hardcover 的平均評分（見下方〈書的評分〉）。
- **Layouts** — vertical Chinese (vertical-rl) with clean page turns, two-column paging on wide screens, single-column paging on phones (never cuts a line in half, and text selection works on iPhone), scrolling everywhere else.
  **版面**：中文直排（翻頁不切半行）、寬螢幕雙欄左右翻、手機單欄翻頁（不切半行，iPhone 也能正常選字）、其他上下捲。
- **Contents and images** — the table of contents lists sub-sections, for books and Markdown articles alike, and marks the one you are reading; tap any image to view it enlarged, then zoom in or out step by step with the magnifier buttons.
  **目錄與圖片**：目錄列出小節（電子書和 Markdown 文章都有），並標出正在讀的那一節；點任何圖片都能放大看，再用放大鏡、縮小鏡按鈕一格一格調整大小。
- **Themes** — five themes (two light, three dark) plus "follow system", and an e-ink mode (pure black and white, no animation, page buttons).
  **主題**：五個主題（兩淺三深）加「跟隨系統」，另有電子紙模式（純黑白、不動畫、翻頁鍵）。
- **Typography options** — font size, line height, typeface (sans, serif, kai — Noto Serif TC and LXGW WenKai TC are bundled), margins, line length, paragraph spacing, indent, alignment.
  **排版選項**：字級、行高、字體（黑體、明體、楷體；內建思源宋體與霞鶩文楷）、左右留白、一行最長、段距、首行縮排、對齊。
- **Simplified → Traditional Chinese** display per book (OpenCC), downloaded only when needed.
  **簡轉繁**：每本書可勾選，字典只在需要時下載。
- **Markdown articles** (e.g. web clippings) with optional audio.
  **Markdown 文章**（例如剪藏），有聲音的一樣能跟讀。
- **Pairing** — audio ↔ book matched automatically (sidecar file, title, file name, then text probes); fix the rest by hand.
  **配對**：有聲書與原文自動配對（說明檔、書名、檔名、內容比對），配不到的手動指定。
- **For AI agents** — a read-only API and an agent skill (`skills/tandem`) so your assistant can see what you are reading or listening to right now, with the surrounding text, the chapter, and your highlights.
  **給 AI 助手**：唯讀介面加一個技能（`skills/tandem`），讓 AI 助手看得到你現在讀或聽到哪、前後文、整章內容和畫線。

## Run it ／ 執行

Requirements: Node.js 22.12+.

```sh
git clone https://github.com/fredchu/tandem-reader.git && cd tandem-reader
npm ci
npm run build
TANDEM_LIBRARY=/path/to/epubs npm start   # http://127.0.0.1:8890
```

For more than one folder, audio, or articles, write `data/tandem.yaml` (see `deploy/tandem.example.yaml`):

需要多個資料夾、有聲書或文章時，寫一份 `data/tandem.yaml`（範例見 `deploy/tandem.example.yaml`）：

```yaml
sources:
  - { type: epub, path: /books/epub }
  - { type: audio, path: /books/audio, kind: book }   # <name>.m4a + <name>.vtt (+ <name>.json)
  - { type: md, path: /books/clippings }
```

Audio is a pair of files with the same name: an `.m4a` (or `.mp3`) and a `.vtt` transcript with timings. An optional `.json` sidecar can name the source book (`"source": { "sha256": "…" }`, the EPUB file's SHA-256) for exact pairing.

有聲書是同名的兩個檔：`.m4a`（或 `.mp3`）加一份帶時間的 `.vtt` 逐字稿。可另放 `.json` 說明檔指定原書（`"source": { "sha256": "…" }`，填 EPUB 檔的 SHA-256），配對就不用猜。

## Deploy ／ 部署

`deploy/compose.yml` is an example: books on a NAS mounted read-only over SMB, personal data on the host, two entrances.

`deploy/compose.yml` 是範例：書放在 NAS 用 SMB 唯讀掛載，個人資料放主機本機，兩個入口：

| Port | Behind | Trusts |
|---|---|---|
| 8890 | `tailscale serve` | the `Tailscale-User-Login` header |
| 8891 | Cloudflare Tunnel + Access | only a valid, signed `Cf-Access-Jwt-Assertion` (set `TANDEM_ACCESS_TEAM` and `TANDEM_ACCESS_AUD`) |

**Port 8890 believes whatever `Tailscale-User-Login` header it gets.** Only `tailscale serve` may reach it: keep it bound to `127.0.0.1` (as the example does), never publish it, and do not share its Docker network with containers you do not trust.

**8890 埠相信收到的 `Tailscale-User-Login` 標頭。** 只能讓 `tailscale serve` 連：照範例綁在 `127.0.0.1`，不要對外開，也不要和不信任的容器放在同一個 Docker 網路。

The example puts the container on its own network. To reach 8891 from `cloudflared` in another compose project, add a `compose.override.yml` that joins that project's network (the file is git-ignored). Create `deploy/data` yourself before the first `docker compose up`, so it is owned by you rather than root; the container runs as uid 1000. Set `TZ` for the daily scan and backup times (default UTC).

範例讓容器用自己的網路。要讓別的 compose 專案裡的 `cloudflared` 連到 8891，另寫一份 `compose.override.yml` 加入那個網路（這個檔不進 git）。第一次 `docker compose up` 前先自己建 `deploy/data`，免得被 Docker 建成 root 的；容器用 uid 1000 執行。每天掃描與備份的時間看 `TZ`（預設 UTC）。

### Password login ／ 密碼登入

Without Tailscale or Access, set `TANDEM_PASSWORD` (environment) or `password:` (in `tandem.yaml`). The browser shows a login page; the cookie is signed with a random key kept in `data/session.key` (delete it and restart to sign every device out). Ten wrong passwords in a minute lock login for that minute. Put it behind https if it leaves your home network: the password travels in plain text otherwise.

沒有 Tailscale 也沒有 Access 時，設 `TANDEM_PASSWORD`（環境變數）或 `tandem.yaml` 的 `password:`。瀏覽器會出現登入頁；登入憑證用 `data/session.key` 裡的隨機鑰匙簽名（刪掉這個檔再重開，所有裝置都會登出）。一分鐘內錯 10 次，這一分鐘就不收登入。要從家外面連就一定要放在 https 後面，不然密碼是明文傳送。

Who may sign in, and whose data is whose, is the `users` map in `tandem.yaml` (login → user id). Anyone not listed is refused. Each user has their own progress, highlights and settings; books and pairings are shared. To let only some users change pairings, list their user ids in `pairEditors`; everyone else can view pairings but not change them.

誰能登入、資料算誰的，看 `tandem.yaml` 的 `users` 對照表（登入名 → 使用者代號），不在名單上的一律擋下。每個人的進度、畫線、設定分開，書和配對共用。只想讓某些人改配對，就把他們的使用者代號列在 `pairEditors`，其他人只能看、不能改。

### Covers ／ 封面

The shelf shows each item's own cover, or its paired audiobook's. Articles (Markdown clippings) rarely have one: map an author or category to a logo with `sourceCovers:` in `tandem.yaml`, and those articles show the source's logo instead. The shelf can switch between a list and a cover grid (the button next to settings).

書櫃顯示每本書自己的封面，沒有就用配對有聲書的封面。文章（Markdown 剪藏）多半沒有封面：在 `tandem.yaml` 的 `sourceCovers:` 把作者或分類對到一張標誌圖，那些文章就顯示來源的標誌。書櫃可以在清單和封面牆之間切換（設定旁邊的按鈕）。

### Sharing ／ 分享

Set `publicBase:` in `tandem.yaml` (for example `https://read.example.com`) to turn sharing on. In the reader, the display panel then has a share switch for articles and ebooks: anyone with the link opens `/s/<code>` in a read-only reader with the text only, no audio, optionally with your highlights and notes. Visitors cannot highlight, and nothing they do is saved. Links work until you turn sharing off (Settings lists every shared item). `shareStripDomains:` lists newsletter domains whose links (unsubscribe, view in browser) are removed from shared copies.

The `/s/` paths and `/robots.txt` must be reachable without signing in: with Cloudflare Access, add a bypass application for those two paths. `robots.txt` lets only link-preview bots (X, Facebook, Discord, Telegram, Slack, LinkedIn, iMessage, WhatsApp) read `/s/`, so links get a title, image and description when pasted.

在 `tandem.yaml` 設 `publicBase:`（例如 `https://read.example.com`）就會打開分享。閱讀器的「顯示」裡會多一個分享開關，文章和電子書都能分享：拿到網址的人打開 `/s/<碼>`，看到的是唯讀的閱讀器，只有文字、沒有聲音，可選擇帶上你的畫線和備註。訪客不能畫線，做什麼都不會存。關掉分享網址就失效（設定頁列出所有分享中的項目）。`shareStripDomains:` 列出電子報網域，分享出去的版本會拿掉那些連結（退訂、在瀏覽器開啟）。

`/s/` 與 `/robots.txt` 要能免登入打開：用 Cloudflare Access 的話，替這兩個路徑加一個略過登入的應用。`robots.txt` 只讓連結預覽程式（X、Facebook、Discord、Telegram、Slack、LinkedIn、iMessage、WhatsApp）讀 `/s/`，貼網址時才會出現標題、圖片和描述。

### Book ratings ／ 書的評分

Set `HARDCOVER_TOKEN` (environment) or `hardcoverToken:` (in `tandem.yaml`) to a token from your Hardcover account settings (Hardcover API → New API Key; read access is enough). After each scan the server looks up every EPUB on [Hardcover](https://hardcover.app) — by ISBN first, then by title and author — and the shelf shows the average rating for books with at least ten ratings. Results are kept for 30 days. Without a token nothing is sent anywhere.

設 `HARDCOVER_TOKEN`（環境變數）或 `tandem.yaml` 的 `hardcoverToken:`，填 Hardcover 帳號設定頁產生的通行碼（Hardcover API → New API Key，給讀取權限就夠）。每次掃描完，伺服器會向 [Hardcover](https://hardcover.app) 查每本 EPUB 的評分（先用 ISBN，查不到再用書名加作者），至少十人評分的書會在書櫃顯示平均星數。查到的結果保留 30 天。沒設通行碼就不會向外送任何東西。

`user.db` is backed up daily to `TANDEM_BACKUP` (14 copies); `deploy/backup-to-nas.sh` copies the newest one elsewhere.

`user.db` 每天備份到 `TANDEM_BACKUP`（留 14 份），`deploy/backup-to-nas.sh` 可以把最新一份推到別處。

## For AI agents ／ 給 AI 助手

`skills/tandem` is an Agent Skill (the folder format Claude Code and other agents load): a `SKILL.md` that tells the assistant when and how to look, and `bin/tandem`, a read-only command that needs only `sh` and `curl`. It never adds, changes or deletes highlights or progress.

`skills/tandem` 是一個 AI 助手技能：`SKILL.md` 告訴助手什麼時候、怎麼查，`bin/tandem` 是只讀不寫的指令，只需要 `sh` 和 `curl`，不會新增、修改或刪除畫線與進度。

Install for Claude Code ／ 裝到 Claude Code：

```sh
ln -s "$PWD/skills/tandem" ~/.claude/skills/tandem
```

Other agents that read Agent Skills: link the same folder into their skills directory. ／ 其他支援這種技能格式的助手：把同一個資料夾連到它們的技能目錄。

Tell it where your server is in `~/.config/tandem/agent.env` (or environment variables) ／ 在 `~/.config/tandem/agent.env`（或環境變數）寫伺服器在哪：

```sh
TANDEM_URL=https://tandem.example.ts.net   # default http://127.0.0.1:8890
TANDEM_PASSWORD=...                         # only with password login ／ 有設密碼才要
TANDEM_ACCESS=cloudflared                   # only behind Cloudflare Access ／ 走 Cloudflare Access 才要
```

| Your setup ／ 架設方式 | What the agent needs ／ 助手要什麼 |
|---|---|
| Local, no users list ／ 本機、沒設名單 | nothing ／ 不用設定 |
| Behind `tailscale serve` | run on a device in your tailnet; Tailscale adds your login ／ 在同一個 tailnet 的裝置上跑，Tailscale 會自動帶上登入名 |
| Password login ／ 密碼登入 | `TANDEM_PASSWORD` (cookie kept in `~/.cache/tandem/cookie`, mode 600) |
| Cloudflare Access | `TANDEM_ACCESS=cloudflared`, signed in with `cloudflared access login` as a listed user ／ 用名單上的帳號先 `cloudflared access login` |

Then ask things like "what am I reading?", "explain the passage I'm on", or "what did I highlight in this book?". ／ 然後就可以問「我讀到哪」「剛讀的這段什麼意思」「我在這本畫了哪些線」。

The command on its own ／ 指令本身：`bin/tandem now | new [days] | text <id> [ch] | toc <id> | marks [id] | search <words> | history <id>` (chapters start at 0 ／ 章號從 0 開始).

## Develop ／ 開發

```sh
npm run dev:server   # API on :8890 (vite proxies /api there)
npm run dev          # front end with hot reload
npm run check        # svelte-check
npm test             # node --test
```

Stack: Svelte 5 + Vite, Hono on Node, better-sqlite3, yauzl (EPUB files are read in place, chapter by chapter, never unpacked).

技術：Svelte 5＋Vite、Node 上的 Hono、better-sqlite3、yauzl（EPUB 不解壓，要哪章讀哪章）。

Design notes: `DESIGN.md`, `PRODUCT.md`. The logo (`public/brand/`) was generated with OpenAI Codex CLI.

## License ／ 授權

Apache-2.0. The test fixture `test/fixtures/lunyu-vertical.epub` contains public-domain text (the Analects).
The bundled typefaces in `src/fonts/` are Noto Serif TC (`src/fonts/OFL.txt`) and LXGW WenKai TC (`src/fonts/OFL-LXGW.txt`), both under the SIL Open Font License 1.1.

Apache-2.0。測試用的 `test/fixtures/lunyu-vertical.epub` 是公版的《論語》。
`src/fonts/` 裡的明體是思源宋體（Noto Serif TC，`src/fonts/OFL.txt`），楷體是霞鶩文楷 TC（LXGW WenKai TC，`src/fonts/OFL-LXGW.txt`），授權都是 SIL Open Font License 1.1。
