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
}

export interface CalendarSettings {
  /** The user's e-mail address (user administration): the Microsoft 365 calendar that gets the blockers. */
  mailbox: string | null
  enabled: boolean
  /** The last problem with the user's Microsoft 365 calendar, e.g. missing rights. */
  lastError: string | null
  sources: CalendarSourceInfo[]
}
