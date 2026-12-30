import { day, euro, REMINDER_LEVELS } from './erp'
import { ciBadge } from './projects'
import { alertLabel, companyName } from './status'

// The start page's list "Braucht Aufmerksamkeit": invoices, mailbox, alerts and red CI in one
// list, most urgent first. Pure, so it is unit tested; the page only draws the result.

export type AttentionTone = 'fail' | 'warn' | 'info'

export interface AttentionItem {
  key: string
  icon: string
  tone: AttentionTone
  title: string
  detail: string
  /** Shown on the right, e.g. an amount; empty for none. */
  value: string
  to: string
}

export interface AttentionInput {
  hasSettings: boolean
  drafts: number
  incomingDueSoon: number
  overdueList: { id: number, number: string | null, customerName: string, dueDate: string | null, openCents: number, reminderLevel: number }[]
  mailWaiting: number
  appOrders: number
  bugReports: number
  alerts: { id: number, kompanie: string, alertKey: string, installationId: string | null }[]
  /** Installation ids of test systems: their alerts say so. */
  testSystems: string[]
  projects: { id: number, name: string, ciStatus: string | null, ciConclusion: string | null }[]
}

const ORDER: Record<AttentionTone, number> = { fail: 0, warn: 1, info: 2 }

export function attentionItems(input: AttentionInput): AttentionItem[] {
  const items: AttentionItem[] = []
  if (!input.hasSettings) {
    items.push({ key: 'settings', icon: 'i-lucide-building-2', tone: 'warn', title: 'Firmendaten fehlen', detail: 'Sie stehen auf jeder Rechnung', value: '', to: '/erp/settings' })
  }
  for (const i of input.overdueList) {
    const reminder = REMINDER_LEVELS[i.reminderLevel]
    items.push({
      key: `invoice-${i.id}`,
      icon: 'i-lucide-alarm-clock',
      tone: 'fail',
      title: `${i.number ?? 'Rechnung'} · ${i.customerName}`,
      detail: `fällig seit ${day(i.dueDate)}${reminder !== undefined ? ` · ${reminder}` : ''}`,
      value: euro(i.openCents),
      to: `/erp/invoice?id=${i.id}`,
    })
  }
  for (const a of input.alerts) {
    items.push({ key: `alert-${a.id}`, icon: 'i-lucide-triangle-alert', tone: 'fail', title: companyName(a.kompanie), detail: (a.installationId !== null && input.testSystems.includes(a.installationId) ? 'Testsystem · ' : '') + alertLabel(a.alertKey), value: '', to: '/alerts' })
  }
  for (const p of input.projects) {
    if (ciBadge(p.ciStatus, p.ciConclusion)[1] === 'fail') {
      items.push({ key: `ci-${p.id}`, icon: 'i-lucide-git-branch', tone: 'fail', title: p.name, detail: 'CI rot', value: '', to: `/project?id=${p.id}` })
    }
  }
  if (input.appOrders > 0) {
    items.push({
      key: 'app-orders', icon: 'i-lucide-shopping-cart', tone: 'warn',
      title: input.appOrders === 1 ? '1 neue Bestellung' : `${input.appOrders} neue Bestellungen`,
      detail: 'Vereins-App oder Vereins-Webseite', value: '', to: '/erp/app-orders',
    })
  }
  if (input.bugReports > 0) {
    items.push({
      key: 'bug-reports', icon: 'i-lucide-bug', tone: 'warn',
      title: input.bugReports === 1 ? '1 Fehlermeldung' : `${input.bugReports} Fehlermeldungen`,
      detail: 'aus den Vereins-Apps', value: '', to: '/bug-reports',
    })
  }
  if (input.mailWaiting > 0) {
    items.push({
      key: 'mailbox', icon: 'i-lucide-inbox', tone: 'warn',
      title: input.mailWaiting === 1 ? '1 Beleg im Postfach' : `${input.mailWaiting} Belege im Postfach`,
      detail: 'warten auf Erfassung', value: '', to: '/erp/incoming',
    })
  }
  if (input.incomingDueSoon > 0) {
    items.push({
      key: 'incoming-due', icon: 'i-lucide-calendar-clock', tone: 'warn',
      title: input.incomingDueSoon === 1 ? '1 Eingangsrechnung bald fällig' : `${input.incomingDueSoon} Eingangsrechnungen bald fällig`,
      detail: 'in den nächsten 7 Tagen', value: '', to: '/erp/incoming',
    })
  }
  if (input.drafts > 0) {
    items.push({
      key: 'drafts', icon: 'i-lucide-file-pen-line', tone: 'info',
      title: input.drafts === 1 ? '1 Rechnungsentwurf' : `${input.drafts} Rechnungsentwürfe`,
      detail: 'warten aufs Festschreiben', value: '', to: '/erp/invoices?filter=draft',
    })
  }
  // Stable sort: within a tone the order above stays (invoices before alerts before CI).
  return items.sort((a, b) => ORDER[a.tone] - ORDER[b.tone])
}

/**
 * Counters of everything still to do, as /api/badges answers them. Each counter is 0 for users
 * whose roles do not open its area, so the total only counts what the user can act on.
 */
export interface OpenTasks {
  alerts: number
  overdueInvoices: number
  mailWaiting: number
  appOrders: number
  bugReports: number
  invoiceDrafts: number
  incomingDueSoon: number
  redCi: number
  missingSettings: boolean
}

/**
 * The number on the app icon and next to "Start": the same things as the list "Braucht
 * Aufmerksamkeit" above, but counted one by one (3 receipts in the mailbox count 3, as each
 * one is a separate task), so the number shrinks with every task done.
 */
export function openTaskCount(t: OpenTasks): number {
  return t.alerts + t.overdueInvoices + t.mailWaiting + t.appOrders + t.bugReports + t.invoiceDrafts + t.incomingDueSoon + t.redCi + (t.missingSettings ? 1 : 0)
}

/** "Guten Morgen" … "Guten Abend" for an hour of the day (0–23). */
export function greeting(hour: number, firstName: string | null = null): string {
  const text = hour >= 5 && hour < 11 ? 'Guten Morgen' : hour >= 11 && hour < 18 ? 'Guten Tag' : 'Guten Abend'
  return firstName === null ? text : `${text}, ${firstName}`
}

/** Usernames that are roles, not names: no "Guten Tag, Admin". */
const NOT_NAMES = new Set(['admin', 'administrator', 'root', 'cockpit', 'user', 'benutzer', 'test', 'info', 'office', 'buero', 'büro', 'steuten'])

/**
 * The first name for the greeting: the stored one, otherwise the first part of the username when it
 * looks like a name ("christian" or "christian.steuten" → "Christian"), otherwise null.
 */
export function firstNameOf(user: { username: string, firstName: string | null }): string | null {
  const stored = user.firstName?.trim() ?? ''
  if (stored !== '') return stored
  const part = user.username.trim().split(/[.@_\s-]/)[0] ?? ''
  if (!/^\p{L}{2,}$/u.test(part) || NOT_NAMES.has(part.toLowerCase())) return null
  return part.charAt(0).toLocaleUpperCase('de') + part.slice(1).toLocaleLowerCase('de')
}
