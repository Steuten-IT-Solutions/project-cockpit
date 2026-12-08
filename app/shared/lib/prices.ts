import type { CatalogItem, CatalogPrice } from '#shared/types/erp'

// Which price an article has for a customer on a day. The article's own price is the default;
// its price list (catalog_prices) can replace it for every customer or for one customer,
// optionally only between two days. Pure, used by the forms in the browser and by the MCP
// server, so both propose the same price.

export type PriceSource = 'customer' | 'list' | 'article'

export interface EffectivePrice {
  unitPriceCents: number
  source: PriceSource
  /** The price-list entry used; null for the article's own price. */
  priceId: number | null
}

type Entry = Pick<CatalogPrice, 'id' | 'customerId' | 'unitPriceCents' | 'validFrom' | 'validUntil'>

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
 * customer before an entry for every customer, among those the one with the latest start
 * (an open start counts as the earliest), then the newest entry; without any, the article's price.
 */
export function effectivePrice(item: Pick<CatalogItem, 'unitPriceCents'>, prices: Entry[], customerId: number | null, day: string): EffectivePrice {
  const valid = prices.filter(p => priceApplies(p, day))
  const newest = (list: Entry[]) => [...list].sort((a, b) => (b.validFrom ?? '').localeCompare(a.validFrom ?? '') || b.id - a.id)[0]
  const own = customerId === null ? undefined : newest(valid.filter(p => p.customerId === customerId))
  if (own !== undefined) return { unitPriceCents: own.unitPriceCents, source: 'customer', priceId: own.id }
  const general = newest(valid.filter(p => p.customerId === null))
  if (general !== undefined) return { unitPriceCents: general.unitPriceCents, source: 'list', priceId: general.id }
  return { unitPriceCents: item.unitPriceCents, source: 'article', priceId: null }
}

/** Checked input of a price-list entry. */
export interface PriceInput {
  customerId: number | null
  unitPriceCents: number
  validFrom: string | null
  validUntil: string | null
  note: string | null
}
