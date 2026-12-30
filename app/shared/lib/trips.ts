// Business trips with the owner's private car, e.g. to a customer. Instead of the real costs of
// the car, 0,30 € count for every kilometre driven, there and back (§ 9 Abs. 1 Satz 3 Nr. 4a Satz 2
// EStG with § 5 Abs. 2 BRKG, applied to businesses by R 4.12 Abs. 2 EStR). The higher commuting
// allowance (Entfernungspauschale) is something else: it counts only one way, to the own office.
// Pure, so it is unit tested; server/lib/erp/trips.ts reads and writes the database.

import { parseAmount } from './costs'
import { cleanText, isoDate, quantity } from './erp'

/** Cents per kilometre with a car. A new rate needs a check by year here; stored trips keep theirs. */
export const CAR_RATE_CENTS = 30

export interface TripInput {
  tripOn: string
  customerId: number | null
  destination: string
  purpose: string
  /** The whole distance, there and back. */
  metres: number
}

export interface Trip extends TripInput {
  id: number
  customerName: string | null
  rateCents: number
  amountCents: number
}

export const tripCents = (metres: number, rateCents: number = CAR_RATE_CENTS): number => Math.round(metres * rateCents / 1000)

/** "12,5 km" */
export const kmText = (metres: number): string => `${quantity(metres)}\u00A0km`

/** Metres from kilometres as typed ("12" or "12,5"); null if it is no such number. */
export function metresFrom(km: unknown): number | null {
  const hundredths = parseAmount(typeof km === 'number' ? String(km) : typeof km === 'string' ? km : '')
  return hundredths === null ? null : hundredths * 10
}

/**
 * Checks a trip as typed on the page or sent by Claude; a German message if something is wrong.
 * `km` is one way when `roundTrip` is true, else the whole distance.
 */
export function tripFromInput(body: Record<string, unknown>, today: string): TripInput | string {
  const tripOn = isoDate(body.tripOn)
  if (tripOn === null) return 'Bitte das Datum der Fahrt angeben.'
  if (tripOn > today) return 'Die Fahrt liegt in der Zukunft. Trag sie ein, wenn du gefahren bist.'
  const destination = cleanText(body.destination, 150)
  if (destination === null) return 'Bitte das Ziel angeben, z. B. den Ort und die Straße.'
  const purpose = cleanText(body.purpose, 200)
  if (purpose === null) return 'Bitte den Anlass angeben, z. B. „Einrichtung beim Kunden“.'
  const single = metresFrom(body.km)
  if (single === null || single === 0) return 'Bitte die Kilometer angeben, z. B. 12 oder 12,5.'
  const metres = body.roundTrip === true ? single * 2 : single
  if (metres > 5_000_000) return 'Mehr als 5.000 km für eine Fahrt? Bitte prüfe die Kilometer.'
  const customer = body.customerId === undefined || body.customerId === null || body.customerId === '' ? null : Number(body.customerId)
  if (customer !== null && (!Number.isSafeInteger(customer) || customer <= 0)) return 'Unbekannter Kunde.'
  return { tripOn, customerId: customer, destination, purpose, metres }
}

export interface TripTotals { count: number, metres: number, amountCents: number }

/** Sums up trips; each is rounded to the cent first, so the total equals the list. */
export const tripTotals = (trips: Pick<Trip, 'metres' | 'amountCents'>[]): TripTotals =>
  ({ count: trips.length, metres: trips.reduce((s, t) => s + t.metres, 0), amountCents: trips.reduce((s, t) => s + t.amountCents, 0) })
