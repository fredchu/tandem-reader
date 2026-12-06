---
name: tandem
description: Read what the user is reading or listening to in their self-hosted Tandem reader (並讀 Tandem) — the current position with the surrounding text, recent books, a chapter's full text, the table of contents, and their highlights and notes. Use when the user asks about the passage, chapter or book they are on, wants it explained, summarised or discussed, asks what they highlighted, or asks what they have been reading or listening to. Triggers include "what am I reading", "explain the passage I'm on", "summarise this chapter", "my highlights in <book>", "where did I stop", "我讀到哪", "剛讀的這段什麼意思", "幫我整理這章", "我在 <書名> 畫了哪些線", "我最近在讀什麼", "有聲書聽到哪了". Read-only. Not for translating books, making audiobooks, structured reading courses, or highlights stored in other services such as Readwise.
---

# Tandem

Tandem keeps the reader's position, highlights and notes on their own server. The `tandem` command in this skill's `bin/` folder reads them. It only reads: it never adds, changes or deletes highlights or progress.

## Setup check

Run `bin/tandem now` (path relative to this skill's folder). If it fails, show the user the error line it printed and stop; do not guess what they are reading. The command reads its settings from environment variables or `~/.config/tandem/agent.env`:

```
TANDEM_URL=https://tandem.example.ts.net     # default http://127.0.0.1:8890
TANDEM_PASSWORD=...                           # only if the server uses password login
TANDEM_ACCESS=cloudflared                     # only behind Cloudflare Access
```

Exit codes: 2 cannot connect, 3 not allowed (password or user list), 4 not found, 5 unexpected reply, 64 wrong usage.

## Commands

Chapter numbers are 0-based everywhere: chapter 0 is the first chapter on screen. `now` also returns `chapterNumber`, the 1-based number to show the user.

| Command | Returns |
|---|---|
| `tandem now [N]` | JSON: `current` (book, chapter, `posQuality`), `context` (about 800 characters before and 1500 after the position), `recent` (last N books, default 5, max 20), `marks` (20 newest highlights) |
| `tandem text <id> [ch]` | plain text of one chapter (for an audiobook, its transcript) |
| `tandem toc <id>` | JSON chapter list: `n` (0-based), `title`, `chars` |
| `tandem marks [id]` | JSON highlights and notes for one book, or the newest 50 across books |
| `tandem search <words> [kind]` | JSON books whose title or author matches; use it to find an `id` |
| `tandem history <id>` | JSON list of saved positions for one book, newest first |

## How to answer

1. Start with `tandem now`. For a question about another book, find it with `search` (or in `recent`) first.
2. Check `current.posQuality` before relying on the position:
   - `exact`: the position was matched by its own text. Use it.
   - `estimated`: only a percentage was saved. Say the passage is approximate.
   - `suspect`: saved as the very end of a chapter with no text anchor, which older versions did by mistake when the reader closed a book. Tell the user the saved position may be wrong and ask where they are, or use `history` to find the last believable position.
3. Use `context` first. Fetch `text` only when the question needs the whole chapter, and `toc` when you need chapter titles or to map a chapter name to its number.
4. Quote the book exactly when you quote it, and name the book and chapter. Keep your explanation separate from the quotation.
5. Audiobooks: `current.sec` is the playback time in seconds. While playing, the position reaches the server about every 20 seconds, so it can lag that much.
6. Highlights and notes are the user's private notes. Use them to answer; do not copy them anywhere else unless asked.
