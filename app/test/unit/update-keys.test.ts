import { mkdtempSync, readdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import nacl from 'tweetnacl'
import { describe, expect, it } from 'vitest'
import { readList } from '../../server/lib/updates/list'
import { PackageStore } from '../../server/lib/updates/packages'
import { openEnvelope, sha256, uploadText, validUpload } from '../../server/lib/updates/signed'
import { allowedVersions, formatKey, keyState, normalizeKey, suggestSlug, validSlug } from '../../shared/lib/updateKeys'

const contract = (until: string, renews = false) => ({ until, renewal: renews ? { date: '2027-01-01', months: 12, amountCents: 10000 } : null })

describe('what a key gets', () => {
  it('follows the maintenance contract', () => {
    expect(keyState({ blocked: false, contract: contract('unbefristet') }, '2027-01-05')).toBe('active')
    expect(keyState({ blocked: false, contract: contract('2027-01-05') }, '2027-01-05')).toBe('active')
    expect(keyState({ blocked: false, contract: contract('2027-01-04') }, '2027-01-05')).toBe('ended')
    // Renewing: the job that moves the date runs only every 15 minutes.
    expect(keyState({ blocked: false, contract: contract('2027-01-04', true) }, '2027-01-05')).toBe('active')
    expect(keyState({ blocked: false, contract: null }, '2027-01-05')).toBe('no_contract')
    expect(keyState({ blocked: true, contract: contract('unbefristet') }, '2027-01-05')).toBe('blocked')
  })

  it('ends with the versions published until the last day', () => {
    const versions = [{ version: '1.0.0.3', published: '2027-01-05' }, { version: '1.0.0.2', published: '2027-01-04' }, { version: '1.0.0.1', published: '2026-12-01' }]
    const names = (state: Parameters<typeof allowedVersions>[2]) => allowedVersions(versions, ['1.0.0.1'], state, contract('2027-01-04')).map(v => v.version)
    expect(names('active')).toEqual(['1.0.0.3', '1.0.0.2'])
    expect(names('ended')).toEqual(['1.0.0.2'])
    expect(names('blocked')).toEqual([])
    expect(names('no_contract')).toEqual([])
  })
})

describe('the key as text', () => {
  it('is readable and forgives typing mistakes', () => {
    const key = formatKey(Uint8Array.from({ length: 25 }, (_, i) => i + 7))
    expect(key).toMatch(/^KA(-[0-9A-HJKMNP-TV-Z]{5}){5}$/)
    const plain = normalizeKey(key)
    expect(plain).toHaveLength(27)
    expect(normalizeKey(` ${key.toLowerCase().replaceAll('-', ' ')} `)).toBe(plain)
    expect(normalizeKey('ka-OOOOO-IIIII-LLLLL-00000-11111')).toBe('KA0000011111111110000011111')
    for (const wrong of ['', 'KA-123', `${key}A`, key.replace('KA', 'KB'), 'x'.repeat(200)]) expect(normalizeKey(wrong)).toBeNull()
  })

  it('suggests an identity', () => {
    expect(suggestSlug('Königs-Kompanie Höxter e. V.')).toBe('koenigs-kompanie-hoexter-e-v')
    expect(validSlug('kompanie-1.a_b')).toBe(true)
    for (const wrong of ['', '../x', 'a b', '-a', 'höxter']) expect(validSlug(wrong)).toBe(false)
  })
})

describe('signatures of the template repository', () => {
  const pair = nacl.sign.keyPair()
  const publicKey = Buffer.from(pair.publicKey).toString('base64')
  const sign = (text: Buffer | string) => Buffer.from(nacl.sign.detached(new Uint8Array(Buffer.from(text)), pair.secretKey)).toString('base64')

  it('opens only what is signed with the trusted key', () => {
    const payload = Buffer.from('{"a":"ü"}')
    const env = { format: 'kompanie-app-signed', keyId: 'x', payload: payload.toString('base64'), signature: sign(payload) }
    expect(openEnvelope(JSON.stringify(env), publicKey)).toEqual({ a: 'ü' })
    expect(openEnvelope(JSON.stringify({ ...env, payload: Buffer.from('{"a":1}').toString('base64') }), publicKey)).toBeNull()
    expect(openEnvelope(JSON.stringify(env), Buffer.from(nacl.sign.keyPair().publicKey).toString('base64'))).toBeNull()
    expect(openEnvelope('null', publicKey)).toBeNull()
    expect(openEnvelope('nonsense', publicKey)).toBeNull()
  })

  it('binds an upload to file, size, place and content', () => {
    const chunk = Buffer.from('abc')
    const sha = sha256(chunk)
    const signature = sign(uploadText(sha, 3, 0, chunk))
    expect(validUpload(sha, 3, 0, chunk, signature, publicKey)).toBe(true)
    expect(validUpload(sha, 3, 1, chunk, signature, publicKey)).toBe(false)
    expect(validUpload(sha, 4, 0, chunk, signature, publicKey)).toBe(false)
    expect(validUpload(sha, 3, 0, Buffer.from('abd'), signature, publicKey)).toBe(false)
    expect(validUpload(sha, 3, 0, chunk, '', publicKey)).toBe(false)
  })
})

describe('the update list', () => {
  const list = {
    format: 1, type: 'updates', kompanie: 'Org/Kern', serial: 5, channels: { early: '1.0.0.2', stable: null }, withdrawn: ['1.0.0.1'],
    versions: [{ version: '1.0.0.2', published: '2027-01-04', files: { standalone: { url: 'https://x.test/1.0.0.2/app.zip', sha256: 'a'.repeat(64), size: 9 } } }],
  }
  it('is read as the template writes it', () => {
    expect(readList(list)).toEqual({
      kompanie: 'Org/Kern', serial: 5, early: '1.0.0.2', stable: null, withdrawn: ['1.0.0.1'],
      versions: [{ version: '1.0.0.2', published: '2027-01-04', files: [{ name: 'app.zip', sha256: 'a'.repeat(64), size: 9 }] }],
    })
  })
  it('is refused when something is missing', () => {
    for (const wrong of [null, [], { ...list, type: 'changelog' }, { ...list, serial: '5' }, { ...list, versions: [{ version: '1.0.0.2', published: '2027-01-04', files: {} }] },
      { ...list, versions: [{ ...list.versions[0], files: { s: { url: 'https://x.test/..', sha256: 'a'.repeat(64), size: 9 } } }] }]) expect(readList(wrong)).toBeNull()
  })
})

describe('the package folder', () => {
  it('joins pieces, checks the sum and tidies up', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'packages-'))
    try {
      const store = new PackageStore(join(dir, 'updates'))
      const content = Buffer.from('0123456789')
      const sha = sha256(content)
      expect(await store.append(sha, 10, 4, content.subarray(4))).toEqual({ state: 'offset', offset: 0 })
      expect(await store.append(sha, 10, 0, content.subarray(0, 4))).toEqual({ state: 'partial', offset: 4 })
      expect(await store.has(sha, 10)).toBe(false)
      expect(await store.append(sha, 10, 4, content.subarray(4))).toEqual({ state: 'complete' })
      expect(await store.has(sha, 10)).toBe(true)
      expect(await store.append('b'.repeat(64), 10, 0, content)).toEqual({ state: 'mismatch' })
      expect(() => store.path('../../etc/passwd')).toThrow()

      const now = Date.now() / 1000
      const old = join(dir, 'updates', `${'c'.repeat(64)}.zip`)
      const fresh = join(dir, 'updates', `${'d'.repeat(64)}.zip`)
      const foreign = join(dir, 'updates', 'readme.txt')
      for (const f of [old, fresh, foreign]) writeFileSync(f, 'x')
      for (const f of [old, foreign, store.path(sha)]) utimesSync(f, now - 90000, now - 90000)
      await store.prune(new Set([sha]), now)
      expect(readdirSync(join(dir, 'updates')).sort()).toEqual([`${sha}.zip`, `${'d'.repeat(64)}.zip`, 'readme.txt'].sort())
    }
    finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
