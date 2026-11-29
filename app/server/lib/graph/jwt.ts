import { createHash, createPrivateKey, randomUUID, sign } from 'node:crypto'
import { certificateDer } from './certificate'

// The two signed tokens the cockpit shows Microsoft, both signed with the private key of a
// certificate that Microsoft knows for the app:
// - the client assertion, to get an access token without a password (OAuth client
//   credentials with a certificate);
// - the proof of possession, to add or remove a certificate of its own (addKey/removeKey).
// https://learn.microsoft.com/entra/identity-platform/certificate-credentials
// https://learn.microsoft.com/graph/application-rollkey-prooftoken

export interface SigningCertificate { certificatePem: string, keyPem: string }

const b64url = (data: Buffer | string) => Buffer.from(data).toString('base64url')

/** RS256 JWT; base64url without "=" padding, as Microsoft requires. */
export function signJwt(header: Record<string, unknown>, payload: Record<string, unknown>, keyPem: string): string {
  const input = `${b64url(JSON.stringify(header))}.${b64url(JSON.stringify(payload))}`
  return `${input}.${b64url(sign('sha256', Buffer.from(input), createPrivateKey(keyPem)))}`
}

/** "x5t": the certificate's SHA-1 thumbprint, base64url, so Microsoft knows which key signed. */
export function thumbprintHeader(certificatePem: string): string {
  return b64url(createHash('sha1').update(certificateDer(certificatePem)).digest())
}

/** Token for the token endpoint; valid for 10 minutes. */
export function clientAssertion(tokenUrl: string, clientId: string, cert: SigningCertificate, nowSeconds: number): string {
  return signJwt(
    { alg: 'RS256', typ: 'JWT', x5t: thumbprintHeader(cert.certificatePem) },
    { aud: tokenUrl, iss: clientId, sub: clientId, jti: randomUUID(), nbf: nowSeconds, iat: nowSeconds, exp: nowSeconds + 600 },
    cert.keyPem,
  )
}

/** Proof for addKey/removeKey: audience is the fixed id of the Azure AD Graph, issuer the app's object id. */
export function proofOfPossession(appObjectId: string, cert: SigningCertificate, nowSeconds: number): string {
  const x5t = thumbprintHeader(cert.certificatePem)
  return signJwt(
    { alg: 'RS256', typ: 'JWT', x5t, kid: Buffer.from(x5t, 'base64url').toString('hex').toUpperCase() },
    { aud: '00000002-0000-0000-c000-000000000000', iss: appObjectId, nbf: nowSeconds, exp: nowSeconds + 600 },
    cert.keyPem,
  )
}
