import { zipFixture } from './zip.ts'

export function marksBook(chapters: string[]) {
  return zipFixture({
    mimetype: 'application/epub+zip',
    'META-INF/container.xml': '<container><rootfiles><rootfile full-path="OPS/book.opf"/></rootfiles></container>',
    'OPS/book.opf': `<package><metadata><title>Marks daily</title><creator>Author</creator><language>en</language></metadata><manifest>${chapters.map((_, i) => `<item id="c${i}" href="c${i}.xhtml" media-type="application/xhtml+xml"/>`).join('')}</manifest><spine>${chapters.map((_, i) => `<itemref idref="c${i}"/>`).join('')}</spine></package>`,
    ...Object.fromEntries(chapters.map((body, i) => [`OPS/c${i}.xhtml`, `<html><body>${body}</body></html>`])),
  })
}

export const footnoteChapter = '<h1>标题 Title 𠀀 İ</h1><p>你好，<em>World</em>！<a epub:type="noteref">99</a>段落<sup>註<a href="#n">12</a></sup>結束。</p><div class="src">Source TEXT</div><div class="tgt">翻譯文字</div><div data-ui="">Hidden UI</div><style>.word{color:red}</style><script>BAD TEXT</script><p>A&nbsp;&amp;B<br/>C &copy; D &#x20000;</p>'
