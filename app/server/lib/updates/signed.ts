import { createHash } from 'node:crypto'
import nacl from 'tweetnacl'

// What the template repository signs with its release key (Ed25519). The cockpit knows only the public
// key: it can check that a list or package comes from the release workflow, but never sign one itself.
// So nobody who breaks into the cockpit can hand the apps foreign code; they check the same signature.

const FORMAT = 'kompanie-app-signed'

export function sha256(data: Buffer | string): string {
  return createHash('sha256').update(data).digest('hex')
}

function verify(message: Buffer, signature: string, publicKey: string): boolean {
  const sig = Buffer.from(signature, 'base64')
  const key = Buffer.from(publicKey, 'base64')
  if (sig.length !== nacl.sign.signatureLength || key.length !== nacl.sign.publicKeyLength) return false
  return nacl.sign.detached.verify(new Uint8Array(message), new Uint8Array(sig), new Uint8Array(key))
}

/** The content of a signed file (the template's SignedEnvelope.php), or null if it is not signed by us. */
export function openEnvelope(json: string, publicKey: string): unknown {
  try {
    const env = JSON.parse(json) as Record<string, unknown> | null
    if (env?.format !== FORMAT || typeof env.payload !== 'string' || typeof env.signature !== 'string') return null
    const bytes = Buffer.from(env.payload, 'base64')
    // The signature covers exactly these bytes, so it is checked before they are read as JSON.
    return verify(bytes, env.signature, publicKey) ? JSON.parse(bytes.toString('utf8')) as unknown : null
  }
  catch {
    return null
  }
}

/**
 * The text the release workflow signs for one piece of a package. The first line keeps it apart from
 * every other thing signed with the same key; the rest binds the signature to this piece.
 */
export function uploadText(sha: string, size: number, offset: number, chunk: Buffer): string {
  return `kompanie-app-upload\n${sha}\n${size}\n${offset}\n${sha256(chunk)}`
}

export function validUpload(sha: string, size: number, offset: number, chunk: Buffer, signature: string, publicKey: string): boolean {
  return verify(Buffer.from(uploadText(sha, size, offset, chunk)), signature, publicKey)
}
