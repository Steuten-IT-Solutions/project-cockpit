// Calendar sync (server/lib/calendar) as shown in ERP → Einstellungen → Kalender.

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
  /** The Microsoft 365 mailbox whose calendar gets the blockers. */
  mailbox: string | null
  enabled: boolean
  sources: CalendarSourceInfo[]
}
