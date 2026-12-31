import { type ContractState, unlimited } from './maintenance'

// Update keys of the company apps: what a key may get. Pure rules, used by the server (which
// enforces them) and by the page "Update-Schlüssel" (which only shows them).

/** What a company booked, named as in the template's update list (UpdateList::OFFERS). */
export const OFFERS = { app: 'Nur App', website: 'Nur Webseite', both: 'App und Webseite' } as const
export type Offer = keyof typeof OFFERS

/**
 * active: new versions. ended: maintenance is over, only versions published until its last day.
 * no_contract: no maintenance contract chosen (or it was deleted), nothing. blocked: by hand, nothing.
 */
export type KeyState = 'active' | 'ended' | 'no_contract' | 'blocked'

export function keyState(key: { blocked: boolean, contract: ContractState | null }, today: string): KeyState {
  if (key.blocked) return 'blocked'
  const c = key.contract
  if (c === null) return 'no_contract'
  // A contract that renews counts as running even if the background job has not moved its date yet.
  return unlimited(c) || c.renewal !== null || c.until >= today ? 'active' : 'ended'
}

export interface ListedVersion { version: string, published: string }

/** The versions a key may download, in the order of the list (newest first). */
export function allowedVersions<T extends ListedVersion>(versions: T[], withdrawn: string[], state: KeyState, contract: ContractState | null): T[] {
  if (state !== 'active' && state !== 'ended') return []
  return versions.filter(v => !withdrawn.includes(v.version) && (state === 'active' || (contract !== null && v.published <= contract.until)))
}

const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'
const KEY = /^KA[0-9A-HJKMNP-TV-Z]{25}$/

/** 25 characters of 5 bits each (125 bits) from 25 random bytes, e.g. "KA-7Q2ZM-…". */
export function formatKey(random: Uint8Array): string {
  if (random.length < 25) throw new Error('25 random bytes are needed.')
  const chars = [...random.slice(0, 25)].map(b => ALPHABET[b & 31]!).join('')
  return `KA-${chars.match(/.{5}/g)!.join('-')}`
}

/**
 * A typed key in its one stored form ("KA" and 25 characters), or null if it cannot be a key. Spaces,
 * dashes and case do not matter; O, I and L, which no key contains, are read as 0 and 1.
 */
export function normalizeKey(input: string): string | null {
  if (input.length > 100) return null
  const plain = input.toUpperCase().replace(/[\s-]+/g, '').replace(/O/g, '0').replace(/[IL]/g, '1')
  return KEY.test(plain) ? plain : null
}

/** The part after "organisation/" for a new company, suggested from its name ("Kompanie Höxter" → "kompanie-hoexter"). */
export function suggestSlug(name: string): string {
  return name.toLowerCase()
    .replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss')
    .normalize('NFD').replace(/\p{M}/gu, '')
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60).replace(/-+$/, '')
}

export function validSlug(slug: string): boolean {
  return /^[A-Za-z0-9][A-Za-z0-9_.-]{0,99}$/.test(slug)
}

export interface KeyInstallation { installationId: string, testSystem: boolean, version: string | null, firstSeen: string, lastSeen: string }

/** One key as the page and the MCP tool see it; never the key itself. */
export interface UpdateKey {
  id: number
  kompanie: string
  name: string
  subscriptionId: number | null
  subscriptionName: string | null
  customerName: string | null
  offer: Offer | null
  note: string | null
  blocked: boolean
  createdAt: string
  replacedAt: string | null
  contract: ContractState | null
  installations: KeyInstallation[]
}
