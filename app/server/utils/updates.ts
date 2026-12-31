import type { H3Event } from 'h3'
import { OFFERS, type Offer } from '#shared/lib/updateKeys'
import { type KeyInput, UpdateKeyRepository, UpdateListRepository } from '../lib/updates/keys'
import { PackageStore } from '../lib/updates/packages'
import { UpdateService } from '../lib/updates/service'

// Update keys and packages of the company apps (server/lib/updates). Auto-imported by Nuxt.

/** null without the releases section: it names the template repository the packages come from. */
export function useUpdates(event: H3Event): UpdateService | null {
  const { pool, config } = useCockpit(event)
  const { updates } = useRuntimeConfig(event)
  if (config.releases === null) return null
  return new UpdateService(new UpdateKeyRepository(pool), new UpdateListRepository(pool), new PackageStore(updates.dir), { repo: config.releases.repo, publicKey: updates.publicKey })
}

export const updateKeys = (event: H3Event) => new UpdateKeyRepository(useCockpit(event).pool)

/** The organisation in a company's identity ("organisation/name"): the one the receivers accept. */
export function companyOrg(event: H3Event): string | null {
  const { config } = useCockpit(event)
  return config.statusReports?.org ?? config.releases?.repo.split('/')[0] ?? null
}

/** The key of the route's id; 422 if it is gone. */
export async function requireUpdateKey(event: H3Event) {
  return await updateKeys(event).find(idParam(event)) ?? refuse('Diesen Schlüssel gibt es nicht mehr.')
}

/** The editable fields from the request body; 422 with the German message otherwise. */
export function keyInput(body: Record<string, unknown>): KeyInput {
  const text = (value: unknown) => (typeof value === 'string' ? value.trim() : '')
  const name = text(body.name)
  if (name === '' || name.length > 100) refuse('Bitte den Namen der Kompanie eingeben (höchstens 100 Zeichen).')
  const note = text(body.note)
  if (note.length > 500) refuse('Die Notiz darf höchstens 500 Zeichen lang sein.')
  const offer = body.offer ?? null
  if (offer !== null && !(typeof offer === 'string' && Object.hasOwn(OFFERS, offer))) refuse('Unbekanntes Angebot.')
  const subscriptionId = body.subscriptionId ?? null
  if (subscriptionId !== null && !(Number.isInteger(subscriptionId) && Number(subscriptionId) > 0)) refuse('Unbekannter Wartungsvertrag.')
  return { name, note: note === '' ? null : note, offer: offer as Offer | null, subscriptionId: subscriptionId as number | null }
}
