/**
 * Whether the global search window is open. Shared state, so the search field in the top bar,
 * the field on the start page and the "Suche" tab on phones all open the same window.
 */
export function useSearchWindow() {
  return useState<boolean>('search-window-open', () => false)
}
