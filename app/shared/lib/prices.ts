import type { CatalogItem, CatalogPrice } from '#shared/types/erp'

// Which price an article has for a customer on a day. The article's own price is the default;
// its price list (catalog_prices) can replace it for every customer, for a customer category
// (Kundenkategorie, e.g. "Privat") or for one customer, optionally only between two days. Pure, used by the forms in the browser and by the MCP
// server, so both propose the same price.

export type PriceSource = 'customer' | 'category' | 'list' | 'article'

export interface EffectivePrice {
  unitPriceCents: number
  source: PriceSource
  /** The price-list entry used; null for the article's own price. */
  priceId: number | null
}

type Entry = Pick<CatalogPrice, 'id' | 'customerId' | 'categoryId' | 'unitPriceCents' | 'validFrom' | 'validUntil'>

/** Shown after the price in the article pickers, so it is clear where a price comes from. */
export const PRICE_HINTS: Record<PriceSource, string> = { customer: ' (Kundenpreis)', category: ' (Kategoriepreis)', list: ' (Preisliste)', article: '' }

/** Whom a price is proposed for: a customer with its category (null: no customer chosen yet). */
export interface PriceFor { customerId: number, categoryId: number | null }

/** Whether an entry applies on a day (YYYY-MM-DD; both limits inclusive, null = open). */
export function priceApplies(entry: Pick<Entry, 'validFrom' | 'validUntil'>, day: string): boolean {
  return (entry.validFrom === null || entry.validFrom <= day) && (entry.validUntil === null || entry.validUntil >= day)
}

/** expired: ended before the day; upcoming: starts after it; otherwise active. */
export function priceState(entry: Pick<Entry, 'validFrom' | 'validUntil'>, day: string): 'active' | 'upcoming' | 'expired' {
  if (entry.validUntil !== null && entry.validUntil < day) return 'expired'
  if (entry.validFrom !== null && entry.validFrom > day) return 'upcoming'
  return 'active'
}

/**
 * The price of an article for a customer (null: none chosen yet) on a day: an entry for this
 * customer first, then one for the customer's category, then one for every customer; among
 * entries of the same kind the one with the latest start (an open start counts as the
 * earliest), then the newest entry. Without any, the article's own price.
 */
export function effectivePrice(item: Pick<CatalogItem, 'unitPriceCents'>, prices: Entry[], customer: PriceFor | null, day: string): EffectivePrice {
  const valid = prices.filter(p => priceApplies(p, day))
  const newest = (list: Entry[]) => [...list].sort((a, b) => (b.validFrom ?? '').localeCompare(a.validFrom ?? '') || b.id - a.id)[0]
  const own = customer === null ? undefined : newest(valid.filter(p => p.customerId === customer.customerId))
  if (own !== undefined) return { unitPriceCents: own.unitPriceCents, source: 'customer', priceId: own.id }
  const category = customer?.categoryId == null ? undefined : newest(valid.filter(p => p.customerId === null && p.categoryId === customer.categoryId))
  if (category !== undefined) return { unitPriceCents: category.unitPriceCents, source: 'category', priceId: category.id }
  const general = newest(valid.filter(p => p.customerId === null && p.categoryId === null))
  if (general !== undefined) return { unitPriceCents: general.unitPriceCents, source: 'list', priceId: general.id }
  return { unitPriceCents: item.unitPriceCents, source: 'article', priceId: null }
}

/** For the forms: the customer with this id (a number or a select's string) and its category, or null. */
export function priceFor(customerId: unknown, customers: { id: number, categoryId?: number | null }[]): PriceFor | null {
  const id = Number(customerId)
  if (!Number.isInteger(id) || id <= 0) return null
  return { customerId: id, categoryId: customers.find(c => c.id === id)?.categoryId ?? null }
}

/** Checked input of a price-list entry. */
export interface PriceInput {
  /** At most one of the two; both null = every customer. */
  customerId: number | null
  categoryId: number | null
  unitPriceCents: number
  validFrom: string | null
  validUntil: string | null
  note: string | null
}
