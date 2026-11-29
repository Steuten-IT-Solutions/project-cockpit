/** Counters shown in the navigation; one request shared by the layout and the start page. */
export interface Badges {
  alerts: number
  overdueInvoices: number
  mailWaiting: number
}

export function useBadges() {
  return useFetch<Badges>('/api/badges', { key: 'nav-badges', default: () => ({ alerts: 0, overdueInvoices: 0, mailWaiting: 0 }) })
}
