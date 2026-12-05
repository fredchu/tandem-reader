import { test } from 'node:test'
import assert from 'node:assert/strict'
import { generateKeyPairSync, createSign } from 'node:crypto'
import { accessEmail } from '../server/access.ts'

const TEAM = 'https://example.cloudflareaccess.com'
const AUD = 'aud-123'
const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'k1' }
globalThis.fetch = (async () => new Response(JSON.stringify({ keys: [jwk] }))) as typeof fetch

function sign(body: object, key = privateKey, kid = 'k1') {
  const enc = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url')
  const data = `${enc({ alg: 'RS256', kid })}.${enc(body)}`
  return `${data}.${createSign('RSA-SHA256').update(data).sign(key).toString('base64url')}`
}
const now = Math.floor(Date.now() / 1000)
const good = { iss: TEAM, aud: [AUD], exp: now + 600, email: 'Fred@Example.com' }

test('有效通行證拿到信箱（轉小寫）', async () => {
  assert.equal(await accessEmail(sign(good), TEAM, AUD), 'fred@example.com')
})
test('別的應用程式、過期、別人簽的都擋', async () => {
  assert.equal(await accessEmail(sign({ ...good, aud: ['other'] }), TEAM, AUD), null)
  assert.equal(await accessEmail(sign({ ...good, exp: now - 600 }), TEAM, AUD), null)
  assert.equal(await accessEmail(sign({ ...good, iss: 'https://evil.cloudflareaccess.com' }), TEAM, AUD), null)
  const other = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey
  assert.equal(await accessEmail(sign(good, other), TEAM, AUD), null)
  assert.equal(await accessEmail(undefined, TEAM, AUD), null)
  assert.equal(await accessEmail('a.b.c', TEAM, AUD), null)
})
