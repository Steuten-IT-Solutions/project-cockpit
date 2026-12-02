import { euro } from '#shared/lib/erp'
import type { Args } from './tools'

// How the tools hand data to Claude. Pure, so it is unit tested.

/**
 * Adds a readable euro text next to every amount in cents, also in nested objects and lists:
 * { grossCents: 11900 } → { grossCents: 11900, grossEur: '119,00 €' }. Claude computes with the
 * cents and quotes the text, so it does not have to divide by 100 itself.
 */
export function withEuro<T>(value: T): T {
  if (Array.isArray(value)) return value.map(v => withEuro(v)) as T
  if (typeof value !== 'object' || value === null) return value
  const out: Record<string, unknown> = {}
  for (const [key, v] of Object.entries(value as Record<string, unknown>)) {
    out[key] = withEuro(v)
    if (key.endsWith('Cents') && typeof v === 'number') out[`${key.slice(0, -5)}Eur`] = euro(v)
    else if (key === 'cents' && typeof v === 'number') out.eur = euro(v)
  }
  return out as T
}

/**
 * Renames amounts in cents that do not say so in their name (e.g. the year report's "revenue")
 * to "…Cents", also nested, so withEuro adds their euro text and Claude reads them right.
 */
export function centsNamed<T>(value: T, keys: ReadonlySet<string>): T {
  if (Array.isArray(value)) return value.map(v => centsNamed(v, keys)) as T
  if (typeof value !== 'object' || value === null) return value
  const out: Record<string, unknown> = {}
  for (const [key, v] of Object.entries(value as Record<string, unknown>)) {
    out[keys.has(key) && typeof v === 'number' ? `${key}Cents` : key] = centsNamed(v, keys)
  }
  return out as T
}

export const DEFAULT_LIMIT = 50
export const MAX_LIMIT = 200

/** JSON Schema of the paging arguments every list tool takes. */
export const PAGING = {
  limit: { type: 'integer', minimum: 1, maximum: MAX_LIMIT, description: `Höchstens so viele Einträge (Standard ${DEFAULT_LIMIT}).` },
  offset: { type: 'integer', minimum: 0, description: 'So viele Einträge überspringen (zum Blättern).' },
}

/** One page of a list, with the total, so Claude knows whether to ask for more. */
export function page<T>(items: T[], args: Args): { total: number, offset: number, count: number, items: T[] } {
  const limit = args.int('limit', { min: 1, max: MAX_LIMIT }) ?? DEFAULT_LIMIT
  const offset = args.int('offset', { min: 0 }) ?? 0
  const slice = items.slice(offset, offset + limit)
  return { total: items.length, offset, count: slice.length, items: slice }
}

/** Whether a calendar day lies within from and to (both optional, both inclusive). */
export function inRange(date: string | null, from: string | null, to: string | null): boolean {
  if (from === null && to === null) return true
  if (date === null) return false
  return (from === null || date >= from) && (to === null || date <= to)
}

/** Whether every word of the query occurs in one of the fields (case does not matter). */
export function matchesText(fields: (string | null | undefined)[], query: string | null): boolean {
  if (query === null) return true
  const text = fields.filter(f => f !== null && f !== undefined).join(' ').toLocaleLowerCase('de')
  return query.toLocaleLowerCase('de').split(/\s+/).filter(w => w !== '').every(w => text.includes(w))
}

/** JSON Schema of a date argument. */
export function dateSchema(description: string) {
  return { type: 'string', format: 'date', description: `${description} (JJJJ-MM-TT)` }
}
