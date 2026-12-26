import type { OpenTasks } from '#shared/lib/start'

/** Counters shown in the navigation and on the app icon; one request shared by the layout and the start page. */
export type Badges = OpenTasks & { total: number }

const NONE: Badges = { alerts: 0, overdueInvoices: 0, mailWaiting: 0, appOrders: 0, bugReports: 0, invoiceDrafts: 0, incomingDueSoon: 0, redCi: 0, missingSettings: false, total: 0 }

export function useBadges() {
  return useFetch<Badges>('/api/badges', { key: 'nav-badges', default: () => ({ ...NONE }) })
}
