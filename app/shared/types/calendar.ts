import type { ArticleProposal } from '../lib/signatures'
import type { SignatureSummary } from './erp'

// Calendar sync (server/lib/calendar) as shown on "Mein Kalender" (each user their own).

export interface CalendarSourceInfo {
  id: number
  name: string
  /** Only the host of the secret address (e.g. calendar.google.com); the address itself never leaves the server. */
  host: string
  enabled: boolean
  lastSyncAt: string | null
  lastError: string | null
  /** Appointments found in the last read, within the synced period. */
  lastCount: number | null
  /** Blockers the cockpit currently keeps for this calendar (not yet over). */
  blockers: number
  /** Appointments (or series) the user removed by hand; the sync makes no blocker for them. */
  hidden: number
}

export interface CalendarSettings {
  /** The user's e-mail address (user administration): the Microsoft 365 calendar that gets the blockers. */
  mailbox: string | null
  enabled: boolean
  /** The last problem with the user's Microsoft 365 calendar, e.g. missing rights. */
  lastError: string | null
  sources: CalendarSourceInfo[]
  /** The user's secret calendar address (own calendar without blockers), or null. */
  feedUrl: string | null
}

/** A customer of the ERP, as linked to an appointment. */
export interface CalendarCustomer {
  id: number
  name: string
  /** One line ("Weg 1, 40668 Meerbusch"), only in the choices of the form: proposed as the address for "Vor Ort". */
  address?: string
}

/** An appointment of the user's own Microsoft 365 calendar, for the calendar view. */
export interface CalendarEvent {
  id: string
  title: string
  /** UTC, 'YYYY-MM-DD HH:MM:SS'. For all-day appointments midnight of the day (end exclusive). */
  start: string
  end: string
  allDay: boolean
  /** Graph's "Anzeigen als": free, tentative, busy, oof, workingElsewhere, unknown. */
  showAs: string
  location: string | null
  /** Opens the appointment in Outlook on the web. */
  link: string | null
  /** For blockers made by the calendar sync: the name of the calendar they stand for. */
  blockerOf: string | null
  /** The customer the appointment is for (for a series: the series'); always null for users without the sales role. */
  customer: CalendarCustomer | null
  /** "Art": Teams, Telefon, Vor Ort or Sonstiges (an Outlook category, shared/lib/calendar.ts), or null. */
  kind: string | null
}

/** One appointment with its details, for the appointment card. */
export interface CalendarEventDetail extends CalendarEvent {
  /** The appointment's text as plain text (for blockers: title and description of the original appointment). */
  notes: string | null
  organizer: string | null
  attendees: { name: string, address: string | null, response: string }[]
  /** Link to join the online meeting (Teams), if it has one. */
  joinUrl: string | null
  /** The user may change and delete it in the cockpit: own appointments, not blockers or invitations. */
  editable: boolean
  /** One appointment of a series: changes and deleting apply to this one only. */
  occurrence: boolean
  /** The series it belongs to (to delete the whole series), or null. */
  seriesId: string | null
  /** Left out of the user's calendar address (Outlook category „Nicht im Kalender-Link“). */
  feedExcluded: boolean
  /** A blocker for an appointment of a series: it can be removed with the whole series. */
  blockerSeries: boolean
}

/** What the appointment card needs to have the order confirmed (components/CalendarEventOrder.vue). */
export interface CalendarEventOrder {
  /** Only private customers confirm an order per appointment; for others nothing is shown. */
  consumer: boolean
  email: string | null
  /** The customer's agreed hourly rate, proposed first; null without an agreement. */
  agreedRate: string | null
  /** The articles to choose from with their price for this customer, and the one proposed without an agreed rate. */
  articles: ArticleProposal[]
  defaultArticleId: number | null
  /** The order this appointment belongs to. */
  order: SignatureSummary | null
  /** The order names this appointment (and not another one it belongs to as well). */
  named: boolean
  /** The other appointments of the order. */
  others: { start: string, allDay: boolean }[]
  /** Orders of the customer this appointment can belong to instead of a new one. */
  orders: SignatureSummary[]
}

/** The appointment an unconfirmed order names, compared with the calendar. */
export type AppointmentState = 'ok' | 'moved' | 'gone'

/** What happens to an order when an appointment is deleted (server/lib/erp/orderAppointments.ts). */
export interface CalendarOrderEffect {
  id: number
  name: string
  customerName: string
  effect: 'none' | 'discard' | 'contract' | 'rename'
}

/** One day of the view (local date), with its appointments and their local times. */
export interface CalendarDay {
  /** 'YYYY-MM-DD' in the cockpit's time zone. */
  date: string
  events: (CalendarEvent & {
    /** 'HH:MM' on this day, or null when it started on an earlier day / is all-day. */
    from: string | null
    /** 'HH:MM' on this day ('24:00' when it ends at midnight), or null when it goes on to a later day / is all-day. */
    to: string | null
  })[]
}
