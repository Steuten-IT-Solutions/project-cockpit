import type { H3Event } from 'h3'
import type { CompanySettings } from '#shared/types/erp'
import { SignatureRepository } from '../lib/erp/signatures'

// Shared by the routes behind a customer's link (server/api/confirm, server/api/withdrawal).

/** The signature of ?token= or of the body; null if the link is unknown or too old. */
export function signatureOfLink(event: H3Event, token: unknown) {
  return new SignatureRepository(useErp(event).pool).byToken(typeof token === 'string' ? token : '', signatureServices(event))
}

/** A short note to the company itself. A failing mail never undoes what the customer did. */
export async function noteToCompany(event: H3Event, settings: CompanySettings | null, mail: { subject: string, text: string }, replyTo: string): Promise<void> {
  const from = settings?.mailFromOrder ?? settings?.mailFrom ?? null
  if (from === null || !settings?.email) return
  await useErp(event).mail({ from, to: settings.email, replyTo, ...mail, attachments: [] })
    .catch((e: unknown) => console.error('[cockpit erp] note to the company:', (e as Error).message))
}
