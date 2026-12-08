import { test } from 'node:test'
import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { readMeta, readEntry, sanitizeDoc, forget } from '../server/epub.ts'
import { htmlMarkIndex } from '../server/marks.ts'

test('R2 #4: report conservative projection acceptance for real EPUB chapters', async () => {
  const files = [resolve('test/fixtures/lunyu-vertical.epub'), ...JSON.parse(process.env.TANDEM_MARKS_AUDIT_BOOKS ?? '[]') as string[]]
  for (const file of files.filter(existsSync)) {
    const meta = await readMeta(file)
    const hrefs = new Map(meta.spine.map((c, i) => [c.href, i]))
    const rejected: { chapter: string; reason: string }[] = []
    for (const ch of meta.spine) {
      const raw = await readEntry(file, ch.href)
      try {
        if (!raw) throw new Error('missing chapter')
        htmlMarkIndex(sanitizeDoc(raw.toString('utf8'), ch.href, (p) => '/api/file/id/' + p, (h) => hrefs.get(h) ?? null).html)
      } catch (e) { rejected.push({ chapter: ch.href, reason: String(e) }) }
    }
    console.log('R2 real EPUB audit:', JSON.stringify({ file, chapters: meta.spine.length, rejected: rejected.length, reasons: rejected }))
    await forget(file)
  }
})
