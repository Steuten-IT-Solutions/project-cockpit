import type { H3Event } from 'h3'
import { contractName } from '#shared/lib/signatures'
import type { AppointmentState, CalendarOrderEffect } from '#shared/types/calendar'
import type { SignatureSummary } from '#shared/types/erp'
import { customerOf } from '../lib/calendar/customers'
import { readEvent, toDetail } from '../lib/calendar/view'
import { type AppointmentLink, eventKey, OrderAppointments, removalEffect } from '../lib/erp/orderAppointments'
import { type NamedAppointment, SignatureRepository } from '../lib/erp/signatures'
import { type GraphClient, GraphError } from '../lib/graph/client'
import { graphProblem } from '../lib/graph/microsoft'

// Orders and the appointments they belong to. The appointments live in Microsoft 365 and can be
// moved or deleted in Outlook without the cockpit noticing, so they are looked up when it matters.

const isGone = (e: unknown) => e instanceof GraphError && (e.status === 404 || e.code === 'ErrorItemNotFound')

/** The appointment ?id= in the user's own mailbox with its private customer, for the order routes. */
export async function orderEvent(event: H3Event, userId: number) {
  const id = getQuery(event).id
  if (typeof id !== 'string' || id === '' || id.length > 512) refuse('Ungültiger Termin.')
  const { mailbox, client, blockers } = await ownCalendar(event, userId)
  let detail
  try {
    detail = toDetail(await readEvent(client, mailbox, id), blockers)
  }
  catch (e) {
    if (isGone(e)) refuse('Den Termin gibt es nicht mehr.')
    refuse(graphProblem(e))
  }
  const linked = customerOf(await useCalendarCustomers(event).forEvents(userId, [id, detail.seriesId ?? '']), id, detail.seriesId)
  if (linked === null) refuse('Ordne dem Termin zuerst einen Kunden zu.')
  if ((await useErp(event).master.customer(linked.id))?.kind !== 'private') refuse('Nur Privatkunden bestätigen einen Auftrag je Termin.')
  return { detail, customerId: linked.id, appointment: { eventId: id, seriesId: detail.seriesId, userId, start: detail.start, allDay: detail.allDay } }
}

interface Found { link: AppointmentLink, state: 'there' | 'gone' | 'unknown', start: string, allDay: boolean }

/** Looks the appointments up in their owners' calendars. What cannot be looked up counts as unknown. */
export async function lookUp(event: H3Event, links: AppointmentLink[]): Promise<Found[]> {
  const calendar = useCalendar(event)
  const access = new Map<number, Promise<{ mailbox: string, client: GraphClient } | null>>()
  const open = (userId: number) => {
    if (!access.has(userId)) {
      access.set(userId, (async () => {
        const [{ mailbox }, client] = await Promise.all([calendar.viewContext(userId), calendar.client()])
        return mailbox === null || client === null ? null : { mailbox, client }
      })())
    }
    return access.get(userId)!
  }
  return Promise.all(links.map(async (link): Promise<Found> => {
    const stored = { link, start: link.start, allDay: link.allDay }
    if (link.eventId === null || link.userId === null) return { ...stored, state: 'unknown' }
    try {
      const own = await open(link.userId)
      if (own === null) return { ...stored, state: 'unknown' }
      const e = await readEvent(own.client, own.mailbox, link.eventId)
      if (e.isCancelled === true) return { ...stored, state: 'gone' }
      return { link, state: 'there', start: e.start.dateTime.slice(0, 19).replace('T', ' '), allDay: e.isAllDay === true }
    }
    catch (e) {
      if (isGone(e)) return { ...stored, state: 'gone' }
      console.error('[cockpit calendar] appointment of an order:', (e as Error).message)
      return { ...stored, state: 'unknown' }
    }
  }))
}

/**
 * Whether the appointment an unconfirmed order names still stands. Microsoft not answering must not
 * keep a customer from ordering, so that counts as "ok".
 */
export async function appointmentState(event: H3Event, s: SignatureSummary): Promise<AppointmentState> {
  if (s.signedAt !== null || s.appointmentStart === null) return 'ok'
  const { pool } = useErp(event)
  const key = await new SignatureRepository(pool).namedKey(s.id)
  const link = (await new OrderAppointments(pool).ofOrder(s.id)).find(l => l.eventKey === key)
  // Taken off the order without a new one being named: nothing the customer could still order.
  if (link === undefined) return 'gone'
  const [found] = await lookUp(event, [link])
  if (found!.state !== 'there') return found!.state === 'gone' ? 'gone' : 'ok'
  return found!.start === s.appointmentStart && found!.allDay === s.appointmentAllDay ? 'ok' : 'moved'
}

const named = (f: Found): NamedAppointment => ({ key: f.link.eventKey, start: f.start, allDay: f.allDay })

/**
 * Before a new link goes out: an unconfirmed order names its appointment as it is now. If that one
 * is gone, the next one of the order; without any the order has no purpose.
 */
export async function renewAppointment(event: H3Event, s: SignatureSummary): Promise<void> {
  const state = await appointmentState(event, s)
  if (state === 'ok') return
  const { pool } = useErp(event)
  const signatures = new SignatureRepository(pool)
  const key = await signatures.namedKey(s.id)
  const found = (await lookUp(event, await new OrderAppointments(pool).ofOrder(s.id))).filter(f => f.state !== 'gone').sort((a, b) => a.start.localeCompare(b.start))
  const next = state === 'moved' ? found.find(f => f.link.eventKey === key) : found[0]
  if (next === undefined) refuse('Den Termin zu diesem Auftrag gibt es nicht mehr. Verwirf den Auftrag.')
  await signatures.nameAppointment(s.id, named(next))
}

interface Removal extends CalendarOrderEffect { links: AppointmentLink[], next: NamedAppointment | null }

/** What happens to the orders if these appointments are taken away from them. Changes nothing. */
export async function planRemoval(event: H3Event, links: AppointmentLink[]): Promise<Removal[]> {
  const erp = useErp(event)
  const signatures = new SignatureRepository(erp.pool)
  const appointments = new OrderAppointments(erp.pool)
  const plan: Removal[] = []
  for (const id of new Set(links.map(l => l.signatureId))) {
    const order = await signatures.find(id, erp.master)
    if (order === null) continue
    const going = links.filter(l => l.signatureId === id)
    const keys = new Set(going.map(l => l.eventKey))
    const others = await lookUp(event, (await appointments.ofOrder(id)).filter(l => !keys.has(l.eventKey)))
    // Deleted in Outlook before: such an appointment does not keep the order alive.
    const left = others.filter(f => f.state !== 'gone').sort((a, b) => a.start.localeCompare(b.start))
    const effect = removalEffect(order, left.length, keys.has(await signatures.namedKey(id) ?? ''))
    plan.push({
      id, name: contractName(order), customerName: order.customerName, effect, next: effect === 'rename' ? named(left[0]!) : null,
      links: [...going, ...others.filter(f => f.state === 'gone').map(f => f.link)],
    })
  }
  return plan
}

/** Carries the plan out; gives what the user should know, as sentences. */
export async function applyRemoval(event: H3Event, plan: Removal[]): Promise<string[]> {
  const { pool } = useErp(event)
  const signatures = new SignatureRepository(pool)
  const notes: string[] = []
  for (const r of plan) {
    await new OrderAppointments(pool).unlink(r.links)
    // remove() refuses if the customer confirmed in this very moment; then the contract counts.
    if (r.effect === 'discard' && await signatures.remove(r.id)) notes.push(`${r.name} wurde verworfen, der Link gilt nicht mehr.`)
    else if (r.effect === 'discard' || r.effect === 'contract') notes.push(`${r.name} ist bestätigt und gilt weiter. Kläre das mit ${r.customerName}.`)
    else if (r.effect === 'rename' && await signatures.nameAppointment(r.id, r.next!)) notes.push(`${r.name} nennt jetzt den nächsten Termin. Sende dem Kunden einen neuen Link.`)
  }
  return notes
}

/** The links of the appointment to delete, or of its whole series. */
export function linksOf(event: H3Event, userId: number, eventId: string, seriesId: string | null): Promise<AppointmentLink[]> {
  return new OrderAppointments(useErp(event).pool).ofEvent(userId, eventId, seriesId)
}

export const isNamed = async (event: H3Event, orderId: number, eventId: string): Promise<boolean> =>
  await new SignatureRepository(useErp(event).pool).namedKey(orderId) === eventKey(eventId)
