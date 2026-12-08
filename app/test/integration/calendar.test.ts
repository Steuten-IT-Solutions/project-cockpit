import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createPool, type Pool } from 'mysql2/promise'
import { CalendarCustomers } from '../../server/lib/calendar/customers'
import { parseEventInput, toGraph } from '../../server/lib/calendar/edit'
import { readFeed, setFeedExcluded, toIcs } from '../../server/lib/calendar/feed'
import { CalendarSync } from '../../server/lib/calendar/sync'
import { readCalendar, readEvent, readLinked, toDetail, toEvents } from '../../server/lib/calendar/view'
import { Crypto, deriveAppKey } from '../../server/lib/crypto'
import { MicrosoftGraph } from '../../server/lib/graph/microsoft'
import { CLIENT, type FakeMicrosoft, fakeMicrosoft, OBJECT, TENANT } from '../fakes/microsoft'
import { APP_KEY, databaseUrl, resetDatabase, sql } from './setup'

// The calendar sync against MariaDB, a fake Microsoft (test/fakes/microsoft.ts) and a fake
// calendar address: blockers are made, moved and removed, a broken address keeps them, and each
// user only reaches their own calendars.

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
  let me: number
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
    await sql('UPDATE users SET email = ?', [MAILBOX])
    const [user] = await sql("SELECT id FROM users WHERE username = 'christian'") as { id: number }[]
    me = user!.id
  })
  afterAll(async () => {
    await pool.end()
  })

  it('does nothing while switched off', async () => {
    expect(await sync.run()).toBe('off')
    expect(fake.calls).toEqual([])
  })

  it('makes a private busy blocker for each appointment and stores the address encrypted', async () => {
    await sync.setEnabled(me, true, NOW_SQL)
    await sync.addSource(me, 'Privat', ICS_URL, NOW_SQL)
    ics.body = calendar(
      ['UID:a', 'DTSTART:20261208T080000Z', 'DTEND:20261208T090000Z', 'SUMMARY:Zahnarzt', 'DESCRIPTION:Karte mitnehmen'],
      ['UID:b', 'DTSTART:20261209T080000Z', 'DTEND:20261209T090000Z', 'SUMMARY:Sport'],
      ['UID:c', 'DTSTART:20261210T080000Z', 'DTEND:20261210T090000Z', 'TRANSP:TRANSPARENT'],
    )
    expect(await sync.run()).toEqual({ created: 2, moved: 0, removed: 0, failed: [], more: false })
    expect(blockers()).toEqual(['Blocker: Privat 2026-12-08T08:00:00-09:00:00 busy private', 'Blocker: Privat 2026-12-09T08:00:00-09:00:00 busy private'])
    // Title and description stand in the blocker's text only; the subject stays neutral.
    expect([...fake.events.values()].map(e => e.body!.content.split('\n\n—')[0]).sort()).toEqual(['Termin: Sport', 'Termin: Zahnarzt\n\nKarte mitnehmen'])
    const [stored] = await pool.query('SELECT url FROM calendar_sources') as unknown as [{ url: string }[]]
    expect(stored[0]!.url).not.toContain('calendar.example')
    const settings = await sync.settings(me)
    expect(settings).toMatchObject({ mailbox: MAILBOX, enabled: true, lastError: null })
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

  it('updates the blocker text when only the title changes', async () => {
    ics.body = calendar(
      ['UID:a', 'DTSTART:20261208T120000Z', 'DTEND:20261208T130000Z', 'SUMMARY:Zahnarzt'],
      ['UID:d', 'DTSTART:20261211T080000Z', 'DTEND:20261211T100000Z'],
    )
    expect(await sync.run()).toMatchObject({ created: 0, moved: 1, removed: 0 })
    expect([...fake.events.values()].map(e => e.body!.content.split('\n')[0]).sort()).toEqual(['Termin: Zahnarzt', 'Vom Cockpit eingetragen, weil im Kalender „Privat“ ein Termin steht. Änderungen hier werden beim nächsten Abgleich überschrieben.'])
    ics.body = calendar(['UID:a', 'DTSTART:20261208T120000Z', 'DTEND:20261208T130000Z'], ['UID:d', 'DTSTART:20261211T080000Z', 'DTEND:20261211T100000Z'])
    await sync.run()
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

  it('shows the calendar with the blockers marked', async () => {
    const { mailbox, blockers } = await sync.viewContext(me)
    expect(mailbox).toBe(MAILBOX)
    const client = (await sync.client())!
    const events = toEvents(await readCalendar(client, mailbox!, '2026-12-07T00:00:00Z', '2026-12-14T00:00:00Z'), blockers)
    expect(events.map(e => [e.start, e.title, e.blockerOf])).toEqual([
      ['2026-12-08 14:00:00', 'Blocker: Privat', 'Privat'],
      ['2026-12-11 08:00:00', 'Blocker: Privat', 'Privat'],
    ])
    const card = toDetail(await readEvent(client, mailbox!, events[0]!.id), blockers)
    expect(card).toMatchObject({ title: 'Blocker: Privat', blockerOf: 'Privat', start: '2026-12-08 14:00:00' })
    expect(card.notes).toMatch(/^Vom Cockpit eingetragen/)
  })

  it('lets the user add, change and delete own appointments, which the sync leaves alone', async () => {
    const { mailbox, blockers } = await sync.viewContext(me)
    const client = (await sync.client())!
    const path = `/users/${encodeURIComponent(mailbox!)}/events`
    const input = parseEventInput({ title: 'Kundentermin', startDate: '2026-12-10', startTime: '15:00', endDate: '2026-12-10', endTime: '16:00', notes: 'Agenda' })
    const created = await client.json<{ id: string }>('POST', path, { json: toGraph(input, 'Europe/Berlin') })
    expect(toDetail(await readEvent(client, mailbox!, created.id), blockers)).toMatchObject({ title: 'Kundentermin', notes: 'Agenda', editable: true, blockerOf: null })
    const blocker = [...blockers.keys()][0]!
    expect(toDetail(await readEvent(client, mailbox!, blocker), blockers).editable).toBe(false)
    expect(await sync.run()).toEqual({ created: 0, moved: 0, removed: 0, failed: [], more: false })
    expect(fake.events.has(created.id)).toBe(true)
    await client.call('PATCH', `${path}/${created.id}`, { json: toGraph({ ...input, title: 'Kundentermin (verschoben)', notes: null }, 'Europe/Berlin') })
    expect(fake.events.get(created.id)).toMatchObject({ subject: 'Kundentermin (verschoben)', body: { content: 'Agenda' } })
    await client.call('DELETE', `${path}/${created.id}`)
    expect(fake.events.has(created.id)).toBe(false)
  })

  it('gives each user a secret calendar address of their own calendar without blockers', async () => {
    expect((await sync.settings(me, 'https://cockpit.test')).feedUrl).toBeNull()
    const token = await sync.newFeed(me, NOW_SQL)
    expect((await sync.settings(me, 'https://cockpit.test')).feedUrl).toBe(`https://cockpit.test/api/calendar-feed/${token}.ics`)
    expect(await sync.feedOwner(token)).toBe(me)
    const [stored] = await pool.query('SELECT feed_token_hash AS hash, feed_token_enc AS enc FROM calendar_users WHERE user_id = ?', [me]) as unknown as [{ hash: string, enc: string }[]]
    expect(JSON.stringify(stored)).not.toContain(token)
    const { mailbox, blockers } = await sync.viewContext(me)
    const client = (await sync.client())!
    const own = await client.json<{ id: string }>('POST', `/users/${encodeURIComponent(mailbox!)}/events`, { json: { subject: 'Kundentermin', start: { dateTime: '2026-12-10T15:00:00', timeZone: 'UTC' }, end: { dateTime: '2026-12-10T16:00:00', timeZone: 'UTC' } } })
    const ics = toIcs(await readFeed(client, mailbox!, '2026-12-01T00:00:00Z', '2027-01-01T00:00:00Z'), new Set(blockers.keys()), 'Firma', NOW)
    expect(ics.match(/BEGIN:VEVENT/g)).toHaveLength(1)
    expect(ics).toContain('SUMMARY:Kundentermin')
    // Blockers the cockpit no longer lists (over ones are forgotten, but stay in Outlook) are recognised by their marker.
    const unlisted = toIcs(await readFeed(client, mailbox!, '2026-12-01T00:00:00Z', '2027-01-01T00:00:00Z'), new Set(), 'Firma', NOW)
    expect(unlisted.match(/BEGIN:VEVENT/g)).toHaveLength(1)
    expect(unlisted).not.toContain('Blocker')
    await client.call('DELETE', `/users/${encodeURIComponent(mailbox!)}/events/${own.id}`)
    // A new address replaces the old one; switched off, none works.
    const second = await sync.newFeed(me, NOW_SQL)
    expect([await sync.feedOwner(token), await sync.feedOwner(second)]).toEqual([null, me])
    await sync.removeFeed(me, NOW_SQL)
    expect(await sync.feedOwner(second)).toBeNull()
    expect((await sync.settings(me)).feedUrl).toBeNull()
  })

  it('marks a whole series "Nicht im Kalender-Link", its changed appointments too', async () => {
    const client = (await sync.client())!
    const at = (dateTime: string) => ({ dateTime, timeZone: 'UTC' })
    const add = (id: string, more: Record<string, unknown>) => fake.events.set(id, { id, subject: 'Nicht buchbar', start: at('2026-12-08T08:00:00'), end: at('2026-12-08T17:00:00'), showAs: 'busy', sensitivity: 'normal', ...more })
    add('master', { type: 'seriesMaster', categories: ['Rot'] })
    add('changed', { type: 'exception', seriesMasterId: 'master' })
    add('plain', { type: 'occurrence', seriesMasterId: 'master' })
    await setFeedExcluded(client, MAILBOX, 'master', true, true, NOW)
    expect(fake.events.get('master')!.categories).toEqual(['Rot', 'Nicht im Kalender-Link'])
    expect(fake.events.get('changed')!.categories).toEqual(['Nicht im Kalender-Link'])
    // Plain occurrences take it from the series in Outlook; the fake does not, so they stay as they are.
    expect(fake.events.get('plain')!.categories).toBeUndefined()
    await setFeedExcluded(client, MAILBOX, 'master', true, false, NOW)
    expect(fake.events.get('master')!.categories).toEqual(['Rot'])
    expect(fake.events.get('changed')!.categories).toEqual([])
    for (const id of ['master', 'changed', 'plain']) fake.events.delete(id)
  })

  it('keeps the blockers when the address stops working', async () => {
    ics.status = 404
    const result = await sync.run()
    expect(result).toMatchObject({ created: 0, removed: 0, failed: ['Privat: Die Adresse gilt nicht mehr (HTTP 404). Wurde sie zurückgesetzt oder die Veröffentlichung beendet?'] })
    expect(fake.events.size).toBe(2)
    expect((await sync.settings(me)).sources[0]!.lastError).toContain('HTTP 404')
    ics.status = 200
    ics.body = '<html>Bitte anmelden</html>'
    expect(await sync.run()).toMatchObject({ failed: ['Privat: Die Adresse liefert keinen Kalender im iCal-Format.'] })
    expect(fake.events.size).toBe(2)
  })

  it('does not make blockers again that the user removed by hand, alone or with their series', async () => {
    const single = ['UID:a', 'DTSTART:20261208T140000Z', 'DTEND:20261208T150000Z']
    ics.body = calendar(single, ['UID:w', 'DTSTART:20261209T080000Z', 'DTEND:20261209T090000Z', 'RRULE:FREQ=DAILY;COUNT=3'])
    await sync.run()
    expect(fake.events.size).toBe(4)
    const { blockers: own, series } = await sync.viewContext(me)
    const alone = [...own.keys()].find(id => !series.has(id))!
    const ofSeries = [...series][0]!
    expect(series.size).toBe(3)
    expect(await sync.hide(me, alone, true)).toBe('no-series')
    expect(await sync.hide(me, 'not-a-blocker', false)).toBe('unknown')
    expect(await sync.hide(me, alone, false)).toBe('hidden')
    expect(fake.events.size).toBe(3)
    expect(await sync.run()).toMatchObject({ created: 0, removed: 0 })
    // The whole series: the clicked one goes at once, the others with the next sync.
    expect(await sync.hide(me, ofSeries, true)).toBe('hidden')
    expect(await sync.run()).toMatchObject({ created: 0, removed: 2 })
    expect(fake.events.size).toBe(0)
    const source = (await sync.settings(me)).sources[0]!
    expect(source.hidden).toBe(2)
    expect(await sync.unhide(me, source.id)).toBe(2)
    ics.body = calendar(single)
    expect(await sync.run()).toMatchObject({ created: 1 })
    expect((await sync.settings(me)).sources[0]!.hidden).toBe(0)
  })

  it('keeps a removed blocker away when the calendar gives its appointment a new UID', async () => {
    // Exchange calendars published with "busy" only can do this on every download.
    ics.body = calendar(['UID:first', 'DTSTART:20261208T140000Z', 'DTEND:20261208T150000Z'])
    await sync.run()
    const [id] = [...(await sync.viewContext(me)).blockers.keys()]
    expect(await sync.hide(me, id!, false)).toBe('hidden')
    ics.body = calendar(['UID:second', 'DTSTART:20261208T140000Z', 'DTEND:20261208T150000Z'], ['UID:other', 'DTSTART:20261208T160000Z', 'DTEND:20261208T170000Z'])
    expect(await sync.run()).toMatchObject({ created: 1, removed: 0 })
    expect(blockers()).toEqual(['Blocker: Privat 2026-12-08T16:00:00-17:00:00 busy private'])
    const source = (await sync.settings(me)).sources[0]!
    expect(source.hidden).toBe(1)
    expect(await sync.unhide(me, source.id)).toBe(1)
    expect(await sync.run()).toMatchObject({ created: 1 })
  })

  it('removes the blockers of a deleted calendar and when switched off', async () => {
    ics.body = calendar(['UID:a', 'DTSTART:20261208T140000Z', 'DTEND:20261208T150000Z'])
    const second = await sync.addSource(me, 'Zweiter', ICS_URL, NOW_SQL)
    await sync.run()
    expect(fake.events.size).toBe(2)
    expect(blockers()).toEqual(['Blocker: Privat 2026-12-08T14:00:00-15:00:00 busy private', 'Blocker: Zweiter 2026-12-08T14:00:00-15:00:00 busy private'])
    // Another user can neither see, change nor delete it.
    await sql("INSERT INTO users (username, roles, email, password_hash, totp_secret_enc, created_at) VALUES ('anna', 'sales', 'anna@example.org', 'x', 'x', ?)", [NOW_SQL])
    const [anna] = await sql("SELECT id FROM users WHERE username = 'anna'") as { id: number }[]
    expect((await sync.settings(anna!.id)).sources).toEqual([])
    expect(await sync.updateSource(anna!.id, second, 'x', null, false, NOW_SQL)).toBe(false)
    expect(await sync.deleteSource(anna!.id, second)).toBe(false)
    await sync.deleteSource(me, second)
    expect(await sync.run()).toMatchObject({ removed: 1 })
    expect(blockers()).toEqual(['Blocker: Privat 2026-12-08T14:00:00-15:00:00 busy private'])
    await sync.setEnabled(me, false, NOW_SQL)
    expect(await sync.run(me)).toMatchObject({ removed: 1 })
    expect(fake.events.size).toBe(0)
    expect(await sync.run()).toBe('off')
  })

  it('links appointments to customers per user, by the series for appointments of a series', async () => {
    await sql(`INSERT INTO customers (id, kind, name, street, postcode, city, country, created_at) VALUES
      (31, 'business', 'Acme GmbH', 'Weg 1', '40668', 'Meerbusch', 'DE', UTC_TIMESTAMP()),
      (32, 'private', 'Erika Meier', 'Weg 2', '40668', 'Meerbusch', 'DE', UTC_TIMESTAMP())`)
    await sql('UPDATE customers SET archived_at = UTC_TIMESTAMP() WHERE id = 32')
    const links = new CalendarCustomers(pool)
    expect(await links.choices()).toContainEqual({ id: 31, name: 'Acme GmbH', address: 'Weg 1, 40668 Meerbusch' })
    expect((await links.choices()).some(c => c.id === 32)).toBe(false)
    expect(await links.active(31)).toEqual({ id: 31, name: 'Acme GmbH' })
    expect(await links.active(32)).toBeNull()
    // Graph ids are long; they are stored whole and found by their hash.
    const long = `AAMkAG${'x'.repeat(300)}=`
    await links.set(me, long, 31, NOW_SQL)
    await links.set(me, 'series-1', 31, NOW_SQL)
    await links.set(me, 'series-1', 32, NOW_SQL) // replaces; an archived customer keeps showing where it is linked
    const found = await links.forEvents(me, [long, 'series-1', 'unknown', ''])
    expect(Object.fromEntries(found)).toEqual({ [long]: { id: 31, name: 'Acme GmbH' }, 'series-1': { id: 32, name: 'Erika Meier' } })
    const occurrence = { id: 'occ', subject: 'Termin', start: { dateTime: '2026-12-08T08:00:00', timeZone: 'UTC' }, end: { dateTime: '2026-12-08T09:00:00', timeZone: 'UTC' }, seriesMasterId: 'series-1' }
    expect(toEvents([occurrence], new Map(), found)[0]!.customer).toEqual({ id: 32, name: 'Erika Meier' })
    // Another user sees none of them, even for the same ids.
    const [anna] = await sql("SELECT id FROM users WHERE username = 'anna'") as { id: number }[]
    expect((await links.forEvents(anna!.id, [long, 'series-1'])).size).toBe(0)
    await links.remove(anna!.id, long)
    expect((await links.forEvents(me, [long])).size).toBe(1)
    await links.set(me, long, null, NOW_SQL)
    await links.remove(me, 'series-1')
    expect((await links.forEvents(me, [long, 'series-1'])).size).toBe(0)
  })

  it('finds the upcoming appointments of a customer, series included, and notices deleted ones', async () => {
    const client = (await sync.client())!
    const links = new CalendarCustomers(pool)
    const at = (dateTime: string) => ({ dateTime, timeZone: 'UTC' })
    const add = (id: string, start: string, more: Record<string, unknown> = {}) =>
      fake.events.set(id, { id, subject: id, start: at(`${start}:00`), end: at(`${start.slice(0, 11)}23:00:00`), showAs: 'busy', sensitivity: 'normal', ...more })
    add('past', '2026-12-01T09:00')
    add('soon', '2026-12-10T09:00')
    add('weekly', '2026-12-01T09:00', { type: 'seriesMaster' })
    add('weekly-1', '2026-12-01T09:00', { type: 'occurrence', seriesMasterId: 'weekly' })
    add('weekly-2', '2026-12-15T09:00', { type: 'occurrence', seriesMasterId: 'weekly' })
    for (const id of ['past', 'soon', 'weekly', 'deleted']) await links.set(me, id, 31, NOW_SQL)
    expect((await links.forCustomer(me, 31)).sort()).toEqual(['deleted', 'past', 'soon', 'weekly'])
    expect(await links.forCustomer(me, 32)).toEqual([])
    const found = await readLinked(client, MAILBOX, await links.forCustomer(me, 31), '2026-12-07T10:00:00Z', '2027-12-07T10:00:00Z')
    expect(found.gone).toEqual(['deleted'])
    const customers = await links.forEvents(me, found.events.flatMap(e => [e.id, e.seriesMasterId ?? '']))
    expect(toEvents(found.events, new Map(), customers).map(e => [e.id, e.customer?.name])).toEqual([['soon', 'Acme GmbH'], ['weekly-2', 'Acme GmbH']])
    for (const id of ['past', 'soon', 'weekly', 'weekly-1', 'weekly-2']) fake.events.delete(id)
    for (const id of ['past', 'soon', 'weekly', 'deleted']) await links.remove(me, id)
  })

  it('reports missing rights at Microsoft per user, in German', async () => {
    await sql('UPDATE users SET email = ?', ['someone-else@example.org'])
    await sync.setEnabled(me, true, NOW_SQL)
    expect(await sync.run()).toMatchObject({ failed: [expect.stringContaining('christian: Microsoft hat den Zugriff verweigert')] })
    expect((await sync.settings(me)).lastError).toContain('Microsoft hat den Zugriff verweigert')
  })
})
