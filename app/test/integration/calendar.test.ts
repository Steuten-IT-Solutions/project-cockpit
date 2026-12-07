import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createPool, type Pool } from 'mysql2/promise'
import { CalendarSync } from '../../server/lib/calendar/sync'
import { Crypto, deriveAppKey } from '../../server/lib/crypto'
import { MicrosoftGraph } from '../../server/lib/graph/microsoft'
import { CLIENT, type FakeMicrosoft, fakeMicrosoft, OBJECT, TENANT } from '../fakes/microsoft'
import { APP_KEY, databaseUrl, resetDatabase } from './setup'

// The calendar sync against MariaDB, a fake Microsoft (test/fakes/microsoft.ts) and a fake
// calendar address: blockers are made, moved and removed, and a broken address keeps them.

const MAILBOX = 'christian@example.org'
const ICS_URL = 'https://calendar.example/private/basic.ics'
const NOW_SQL = '2026-12-07 10:00:00'
const NOW = Date.parse('2026-12-07T10:00:00Z')

const calendar = (...events: string[][]) => ['BEGIN:VCALENDAR', 'VERSION:2.0', ...events.flatMap(e => ['BEGIN:VEVENT', ...e, 'END:VEVENT']), 'END:VCALENDAR'].join('\r\n')

describe('Calendar sync', () => {
  let pool: Pool
  let fake: FakeMicrosoft
  let sync: CalendarSync
  let ics: { status: number, body: string }
  const crypto = new Crypto(deriveAppKey(APP_KEY))
  const blockers = () => [...fake.events.values()].map(e => `${e.subject} ${e.start.dateTime}-${e.end.dateTime.slice(11)} ${e.showAs} ${e.sensitivity}`).sort()

  beforeAll(async () => {
    await resetDatabase()
    pool = createPool({ uri: databaseUrl, dateStrings: true, timezone: 'Z' })
    fake = fakeMicrosoft(MAILBOX, [])
    ics = { status: 200, body: '' }
    // Calendar addresses go to the fake calendar, everything else to the fake Microsoft.
    const fetchAll: typeof fetch = async (input, init) => {
      if (String(input) === ICS_URL) return new Response(ics.body, { status: ics.status, headers: { 'Content-Type': 'text/calendar' } })
      return fake.fetch(input, init)
    }
    const graph = new MicrosoftGraph(pool, crypto, { login: 'https://login.test', api: 'https://graph.test' }, fetchAll)
    await graph.save({ tenantId: TENANT, clientId: CLIENT, appObjectId: OBJECT, mailbox: null, fetchEnabled: false, sendEnabled: false }, NOW_SQL)
    const cert = await graph.createCertificate(new Date(), NOW_SQL)
    fake.upload((await graph.certificatePem(cert.id))!)
    sync = new CalendarSync(pool, crypto, graph, 'Europe/Berlin', fetchAll, () => NOW)
  })
  afterAll(async () => {
    await pool.end()
  })

  it('does nothing while switched off', async () => {
    expect(await sync.run()).toBe('off')
    expect(fake.calls).toEqual([])
  })

  it('makes a private busy blocker for each appointment and stores the address encrypted', async () => {
    await sync.saveSettings(MAILBOX, true, NOW_SQL)
    await sync.addSource('Privat', ICS_URL, NOW_SQL)
    ics.body = calendar(
      ['UID:a', 'DTSTART:20261208T080000Z', 'DTEND:20261208T090000Z', 'SUMMARY:Zahnarzt'],
      ['UID:b', 'DTSTART:20261209T080000Z', 'DTEND:20261209T090000Z', 'SUMMARY:Sport'],
      ['UID:c', 'DTSTART:20261210T080000Z', 'DTEND:20261210T090000Z', 'TRANSP:TRANSPARENT'],
    )
    expect(await sync.run()).toEqual({ created: 2, moved: 0, removed: 0, failed: [], more: false })
    expect(blockers()).toEqual(['Blocker: Privat 2026-12-08T08:00:00-09:00:00 busy private', 'Blocker: Privat 2026-12-09T08:00:00-09:00:00 busy private'])
    // No title of the private calendar reaches Microsoft.
    expect(JSON.stringify([...fake.events.values()])).not.toMatch(/Zahnarzt|Sport/)
    const [stored] = await pool.query('SELECT url FROM calendar_sources') as unknown as [{ url: string }[]]
    expect(stored[0]!.url).not.toContain('calendar.example')
    const settings = await sync.settings()
    expect(settings.sources).toMatchObject([{ name: 'Privat', host: 'calendar.example', lastCount: 2, blockers: 2, lastError: null }])
    expect(JSON.stringify(settings)).not.toContain('basic.ics')
  })

  it('moves, removes and adds blockers as the calendar changes, and leaves the rest alone', async () => {
    ics.body = calendar(
      ['UID:a', 'DTSTART:20261208T120000Z', 'DTEND:20261208T130000Z'],
      ['UID:d', 'DTSTART:20261211T080000Z', 'DTEND:20261211T100000Z'],
    )
    expect(await sync.run()).toEqual({ created: 1, moved: 1, removed: 1, failed: [], more: false })
    expect(blockers()).toEqual(['Blocker: Privat 2026-12-08T12:00:00-13:00:00 busy private', 'Blocker: Privat 2026-12-11T08:00:00-10:00:00 busy private'])
    expect(await sync.run()).toEqual({ created: 0, moved: 0, removed: 0, failed: [], more: false })
  })

  it('makes a blocker deleted by hand again', async () => {
    const [first] = fake.events.keys()
    fake.events.delete(first!)
    expect(await sync.run()).toMatchObject({ created: 1, moved: 0, removed: 0 })
    expect(blockers()).toEqual(['Blocker: Privat 2026-12-08T12:00:00-13:00:00 busy private', 'Blocker: Privat 2026-12-11T08:00:00-10:00:00 busy private'])
    ics.body = calendar(['UID:a', 'DTSTART:20261208T140000Z', 'DTEND:20261208T150000Z'], ['UID:d', 'DTSTART:20261211T080000Z', 'DTEND:20261211T100000Z'])
    await sync.run()
    expect(blockers()).toEqual(['Blocker: Privat 2026-12-08T14:00:00-15:00:00 busy private', 'Blocker: Privat 2026-12-11T08:00:00-10:00:00 busy private'])
  })

  it('keeps the blockers when the address stops working', async () => {
    ics.status = 404
    const result = await sync.run()
    expect(result).toMatchObject({ created: 0, removed: 0, failed: ['Privat: Die Adresse gilt nicht mehr (HTTP 404). Wurde sie zurückgesetzt oder die Veröffentlichung beendet?'] })
    expect(fake.events.size).toBe(2)
    expect((await sync.settings()).sources[0]!.lastError).toContain('HTTP 404')
    ics.status = 200
    ics.body = '<html>Bitte anmelden</html>'
    expect(await sync.run()).toMatchObject({ failed: ['Privat: Die Adresse liefert keinen Kalender im iCal-Format.'] })
    expect(fake.events.size).toBe(2)
  })

  it('removes the blockers of a deleted calendar and when switched off', async () => {
    ics.body = calendar(['UID:a', 'DTSTART:20261208T140000Z', 'DTEND:20261208T150000Z'])
    const second = await sync.addSource('acadon', ICS_URL, NOW_SQL)
    await sync.run()
    expect(fake.events.size).toBe(2)
    expect(blockers()).toEqual(['Blocker: Privat 2026-12-08T14:00:00-15:00:00 busy private', 'Blocker: acadon 2026-12-08T14:00:00-15:00:00 busy private'])
    await sync.deleteSource(second)
    expect(await sync.run()).toMatchObject({ removed: 1 })
    expect(blockers()).toEqual(['Blocker: Privat 2026-12-08T14:00:00-15:00:00 busy private'])
    await sync.saveSettings(MAILBOX, false, NOW_SQL)
    expect(await sync.run()).toMatchObject({ removed: 1 })
    expect(fake.events.size).toBe(0)
    expect(await sync.run()).toBe('off')
  })

  it('reports missing rights at Microsoft in German', async () => {
    await sync.saveSettings('someone-else@example.org', true, NOW_SQL)
    await expect(sync.run()).rejects.toThrow('Microsoft hat den Zugriff verweigert')
  })
})
