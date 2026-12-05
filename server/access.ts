import { createPublicKey, createVerify, type KeyObject } from 'node:crypto'

// 驗 Cloudflare Access 的簽名通行證（Cf-Access-Jwt-Assertion）。
// 只信簽名裡的信箱，不信標頭：能連到這個埠的人都能偽造標頭，偽造不了簽名。
let keys = new Map<string, KeyObject>()
let fetchedAt = 0

async function loadKeys(team: string, force = false) {
  if (!force && Date.now() - fetchedAt < 3600_000 && keys.size) return
  const r = await fetch(`${team}/cdn-cgi/access/certs`)
  if (!r.ok) throw new Error(`certs ${r.status}`)
  const { keys: list } = (await r.json()) as { keys: (JsonWebKey & { kid: string })[] }
  keys = new Map(list.map((k) => [k.kid, createPublicKey({ key: k, format: 'jwk' })]))
  fetchedAt = Date.now()
}

const b64 = (s: string) => Buffer.from(s, 'base64url')

export async function accessEmail(token: string | undefined, team: string, aud: string): Promise<string | null> {
  if (!token) return null
  const parts = token.split('.')
  if (parts.length !== 3) return null
  let head: { alg?: string; kid?: string }
  let body: { aud?: string | string[]; iss?: string; exp?: number; nbf?: number; email?: string }
  try {
    head = JSON.parse(b64(parts[0]).toString())
    body = JSON.parse(b64(parts[1]).toString())
  } catch {
    return null
  }
  if (head.alg !== 'RS256' || !head.kid) return null
  try {
    await loadKeys(team)
    if (!keys.has(head.kid)) await loadKeys(team, true) // Cloudflare 換鑰匙了
  } catch {
    return null
  }
  const key = keys.get(head.kid)
  if (!key) return null
  const ok = createVerify('RSA-SHA256').update(`${parts[0]}.${parts[1]}`).verify(key, b64(parts[2]))
  if (!ok) return null
  const now = Date.now() / 1000
  const auds = Array.isArray(body.aud) ? body.aud : [body.aud]
  if (body.iss !== team || !auds.includes(aud)) return null
  if (!body.exp || body.exp < now - 30 || (body.nbf && body.nbf > now + 30)) return null
  return body.email?.toLowerCase() ?? null
}
