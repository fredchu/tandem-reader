// Build identities are the fingerprinted module URLs emitted by Vite.
export function scriptFromHtml(html: string): string | null {
  for (const tag of html.matchAll(/<script\b[^>]*>/gi)) {
    const attrs = new Map<string, string>()
    for (const attr of tag[0].matchAll(/\s([^\s=/>]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/g)) {
      attrs.set(attr[1].toLowerCase(), attr[2] ?? attr[3] ?? attr[4])
    }
    const src = attrs.get('src')
    if (attrs.get('type') === 'module' && src && /^\/assets\/.+\.js$/.test(src)) return src
  }
  return null
}

export function isNewer(current: string | null, remote: string | null): boolean {
  return current !== null && remote !== null && current !== remote
}
