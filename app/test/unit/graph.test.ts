import { createHash, createPrivateKey, verify, X509Certificate } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { createCertificate } from '../../server/lib/graph/certificate'
import { GraphClient, GraphError } from '../../server/lib/graph/client'
import { clientAssertion, proofOfPossession } from '../../server/lib/graph/jwt'
import { graphProblem } from '../../server/lib/graph/microsoft'
import { CLIENT, fakeMicrosoft, OBJECT, TENANT } from '../fakes/microsoft'

const NOW = new Date('2026-11-29T10:00:00Z')
const decode = (part: string) => JSON.parse(Buffer.from(part, 'base64url').toString()) as Record<string, unknown>
const endpoints = { login: 'https://login.test', api: 'https://graph.test' }

describe('Microsoft Graph certificate', () => {
  const cert = createCertificate('Steuten IT Solutions Cockpit', NOW, 365)
  const x509 = new X509Certificate(cert.certificatePem)

  it('is a valid self-signed X.509 certificate with an RSA key', () => {
    expect(x509.verify(x509.publicKey)).toBe(true)
    expect(x509.subject).toBe('CN=Steuten IT Solutions Cockpit')
    expect(x509.issuer).toBe(x509.subject)
    expect(x509.publicKey.asymmetricKeyType).toBe('rsa')
    expect(x509.publicKey.asymmetricKeyDetails?.modulusLength).toBe(2048)
    expect(cert.thumbprint).toBe(x509.fingerprint.replace(/:/g, ''))
    expect(x509.checkPrivateKey(createPrivateKey(cert.keyPem))).toBe(true)
  })

  it('is valid from an hour before now for the given days', () => {
    expect(cert.notBefore).toBe('2026-11-29 09:00:00')
    expect(cert.notAfter).toBe('2027-11-29 09:00:00')
    expect(new Date(x509.validTo).toISOString()).toBe('2027-11-29T09:00:00.000Z')
    // From 2050 on the DER needs GeneralizedTime; Node must still read it.
    const late = new X509Certificate(createCertificate('x', new Date('2049-12-01T00:00:00Z'), 365).certificatePem)
    expect(new Date(late.validTo).getUTCFullYear()).toBe(2050)
  })

  it('signs the client assertion and the proof as Microsoft expects', () => {
    const assertion = clientAssertion('https://login.microsoftonline.com/t/oauth2/v2.0/token', CLIENT, cert, 1_800_000_000).split('.')
    expect(decode(assertion[0]!)).toEqual({ alg: 'RS256', typ: 'JWT', x5t: createHash('sha1').update(x509.raw).digest('base64url') })
    expect(decode(assertion[1]!)).toMatchObject({ aud: 'https://login.microsoftonline.com/t/oauth2/v2.0/token', iss: CLIENT, sub: CLIENT, nbf: 1_800_000_000, exp: 1_800_000_600 })
    expect(verify('sha256', Buffer.from(`${assertion[0]}.${assertion[1]}`), x509.publicKey, Buffer.from(assertion[2]!, 'base64url'))).toBe(true)
    expect(assertion.join('.')).not.toContain('=')
    const proof = proofOfPossession(OBJECT, cert, 1_800_000_000).split('.')
    expect(decode(proof[0]!)).toMatchObject({ alg: 'RS256', kid: cert.thumbprint })
    expect(decode(proof[1]!)).toEqual({ aud: '00000002-0000-0000-c000-000000000000', iss: OBJECT, nbf: 1_800_000_000, exp: 1_800_000_600 })
  })
})

describe('Microsoft Graph client', () => {
  it('signs in with the first certificate Microsoft knows and keeps the token', async () => {
    const fake = fakeMicrosoft('box@example.org', [])
    const unknown = { id: 1, ...createCertificate('a', NOW, 30) }
    const known = { id: 2, ...createCertificate('b', NOW, 30) }
    fake.upload(known.certificatePem)
    const client = new GraphClient(TENANT, CLIENT, [unknown, known], endpoints, fake.fetch)
    await client.accessToken()
    await client.accessToken()
    expect(client.usedCertificate?.id).toBe(2)
    expect(fake.calls.filter(c => c.includes('/token'))).toHaveLength(2) // 1 refused, 1 accepted, then cached
  })

  it('reports Microsoft refusing the certificate', async () => {
    const fake = fakeMicrosoft('box@example.org', [])
    const client = new GraphClient(TENANT, CLIENT, [{ id: 1, ...createCertificate('a', NOW, 30) }], endpoints, fake.fetch)
    const error = await client.accessToken().catch((e: unknown) => e) as GraphError
    expect(error).toBeInstanceOf(GraphError)
    expect(error.code).toBe('invalid_client')
    expect(error.message).not.toContain('Trace ID')
    expect(graphProblem(error)).toContain('Microsoft kennt dieses Zertifikat oder die App nicht')
  })

  it('adds and removes its own certificates with a proof', async () => {
    const fake = fakeMicrosoft('box@example.org', [])
    const current = { id: 1, ...createCertificate('a', NOW, 30) }
    fake.upload(current.certificatePem)
    const client = new GraphClient(TENANT, CLIENT, [current], endpoints, fake.fetch)
    const next = createCertificate('b', NOW, 365)
    const keyId = await client.addKey(OBJECT, next.certificatePem, current)
    expect(fake.keys.get(keyId)?.fingerprint).toBe(new X509Certificate(next.certificatePem).fingerprint)
    await client.removeKey(OBJECT, keyId, current)
    expect(fake.keys.has(keyId)).toBe(false)
    // A proof by a certificate Microsoft does not know is refused.
    const stranger = createCertificate('c', NOW, 30)
    await expect(client.addKey(OBJECT, next.certificatePem, stranger)).rejects.toThrow('Invalid proof')
  })
})
