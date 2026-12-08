// Shared by the time page and ErpLines (invoices, quotes, orders, recurring invoices).
/**
 * Nuxt UI classes for the article pickers: the list may grow wider than the field (up to the
 * screen) and long names wrap instead of being cut off with "…", so similar articles stay
 * distinguishable ("Wartung Kompanie App jährlich" vs. "… monatlich").
 * Lives in app/ because Tailwind only generates classes it finds in the app's own files.
 */
export const ARTICLE_PICKER_UI = {
  content: 'w-max min-w-(--reka-select-trigger-width) max-w-[calc(100vw-3rem)]',
  itemLabel: 'whitespace-normal!',
}
