import { createHash, generateKeyPairSync, randomBytes, sign, X509Certificate } from 'node:crypto'

// The certificate the cockpit signs in to Microsoft with (Microsoft Graph, app-only). Microsoft
// only needs the public certificate; the private key stays in the cockpit's database,
// encrypted with the app key. Node can parse X.509 certificates but not create them, so the
// small self-signed certificate is assembled here in DER (the binary ASN.1 encoding). Pure,
// so the unit tests check the result with Node's own X509Certificate.

export interface GeneratedCertificate {
  /** PKCS#8 private key in PEM, to be encrypted before it is stored. */
  keyPem: string
  certificatePem: string
  /** SHA-1 of the certificate in upper-case hex, as the Entra portal shows it. */
  thumbprint: string
  /** UTC 'YYYY-MM-DD HH:MM:SS'. */
  notBefore: string
  notAfter: string
}

// --- DER building blocks (ITU-T X.690) ---

function length(n: number): Buffer {
  if (n < 0x80) return Buffer.from([n])
  const bytes: number[] = []
  for (let v = n; v > 0; v >>= 8) bytes.unshift(v & 0xff)
  return Buffer.from([0x80 | bytes.length, ...bytes])
}

function tlv(tag: number, content: Buffer): Buffer {
  return Buffer.concat([Buffer.from([tag]), length(content.length), content])
}

const sequence = (...items: Buffer[]) => tlv(0x30, Buffer.concat(items))
const set = (...items: Buffer[]) => tlv(0x31, Buffer.concat(items))

/** A non-negative INTEGER: a leading 0 byte keeps the highest bit from making it negative. */
function integer(value: Buffer): Buffer {
  let v = value
  while (v.length > 1 && v[0] === 0 && (v[1]! & 0x80) === 0) v = v.subarray(1)
  return tlv(0x02, (v[0]! & 0x80) !== 0 ? Buffer.concat([Buffer.from([0]), v]) : v)
}

function oid(dotted: string): Buffer {
  const [a, b, ...rest] = dotted.split('.').map(Number) as [number, number, ...number[]]
  const bytes = [a * 40 + b]
  for (const part of rest) {
    const chunk = [part & 0x7f]
    for (let v = part >> 7; v > 0; v >>= 7) chunk.unshift((v & 0x7f) | 0x80)
    bytes.push(...chunk)
  }
  return tlv(0x06, Buffer.from(bytes))
}

/** UTCTime until 2049, GeneralizedTime from 2050 on (RFC 5280, 4.1.2.5). */
function time(date: Date): Buffer {
  const iso = date.toISOString().replace(/[-:T]/g, '').slice(0, 14)
  return date.getUTCFullYear() < 2050 ? tlv(0x17, Buffer.from(`${iso.slice(2)}Z`)) : tlv(0x18, Buffer.from(`${iso}Z`))
}

const SHA256_WITH_RSA = sequence(oid('1.2.840.113549.1.1.11'), Buffer.from([0x05, 0x00]))

function name(commonName: string): Buffer {
  return sequence(set(sequence(oid('2.5.4.3'), tlv(0x0c, Buffer.from(commonName, 'utf8')))))
}

const sqlTime = (d: Date) => d.toISOString().slice(0, 19).replace('T', ' ')

/** A new RSA key and a self-signed certificate valid for `days` days from `now`. */
export function createCertificate(commonName: string, now: Date, days: number): GeneratedCertificate {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
  // Valid from an hour ago, so a server clock a little ahead of Microsoft's does no harm.
  const notBefore = new Date(Math.floor(now.getTime() / 1000) * 1000 - 3600_000)
  const notAfter = new Date(notBefore.getTime() + days * 86400_000)
  const serial = randomBytes(16)
  serial[0] = serial[0]! & 0x7f
  const issuer = name(commonName)
  const tbs = sequence(
    tlv(0xa0, integer(Buffer.from([2]))), // version 3
    integer(serial),
    SHA256_WITH_RSA,
    issuer,
    sequence(time(notBefore), time(notAfter)),
    issuer, // self-signed: subject = issuer
    publicKey.export({ type: 'spki', format: 'der' }),
  )
  const signature = sign('sha256', tbs, privateKey)
  const der = sequence(tbs, SHA256_WITH_RSA, tlv(0x03, Buffer.concat([Buffer.from([0]), signature])))
  return {
    keyPem: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    certificatePem: pem(der),
    thumbprint: createHash('sha1').update(der).digest('hex').toUpperCase(),
    notBefore: sqlTime(notBefore),
    notAfter: sqlTime(notAfter),
  }
}

function pem(der: Buffer): string {
  const lines = der.toString('base64').match(/.{1,64}/g) ?? []
  return `-----BEGIN CERTIFICATE-----\n${lines.join('\n')}\n-----END CERTIFICATE-----\n`
}

/** The DER bytes of a PEM certificate (what Microsoft's keyCredential and the .cer download take). */
export function certificateDer(certificatePem: string): Buffer {
  return new X509Certificate(certificatePem).raw
}
