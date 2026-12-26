import type { H3Event } from 'h3'
import { AppOrderRepository } from '../../lib/erp/appOrders'
import { ContactLimiter, contactMail, contactResultPath, MAX_BODY, parseContactForm } from '../../lib/website/contact'
import { isOrderForm, orderMail, orderReceiptMail, orderResultPath, parseOrderForm } from '../../lib/website/order'

// The contact form of the company website. The website itself is static HTML that Apache
// serves from website/ on www; only POST /kontakt/senden is forwarded here (bin/server-setup.sh,
// step "website"). No session, no JSON: the browser posts the form and gets redirected to a
// static page, so the site needs no JavaScript.
// The order form of the club app posts here too (hidden field form=order): one forwarded path
// means the web server needs no new rule for it.

/** One limiter for the whole process (see ContactLimiter: memory only, reset on restart). */
const limiter = new ContactLimiter()

/** The body, but at most limit + 1 bytes (one more than allowed marks it as too large). */
async function readCapped(event: H3Event, limit: number): Promise<string> {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of event.node.req) {
    const buffer = chunk as Buffer
    if (size <= limit) chunks.push(buffer.subarray(0, limit + 1 - size))
    size += buffer.length
  }
  return Buffer.concat(chunks).toString('utf8')
}

/** Stores an order and mails company and club. True: show the thank-you page. */
async function placeOrder(event: H3Event, body: string): Promise<boolean> {
  const result = parseOrderForm(body)
  if (result.kind === 'spam') return true
  if (result.kind === 'invalid' || !limiter.allow(clientIp(event), Math.floor(Date.now() / 1000))) return false
  const { contactTo, contactFrom } = useRuntimeConfig(event).website
  const erp = useErp(event)
  try {
    await new AppOrderRepository(erp.pool).create(result.order, erp.now())
  }
  catch (e) {
    console.error('[website order] storing failed:', e)
    return false
  }
  // The order is stored and shown in the ERP, so a failing mail must not make the club order
  // again. Each mail on its own: one failing does not stop the other.
  for (const mail of [orderMail(result.order, contactTo, contactFrom), orderReceiptMail(result.order, contactTo, contactFrom)]) {
    await erp.mail(mail).catch((e: unknown) => console.error('[website order] sending failed:', e))
  }
  return true
}

export default defineEventHandler(async (event) => {
  const website = useRuntimeConfig(event).website
  // Only through the website's own host name, never through the cockpit's address.
  if (website.host === '' || getRequestHost(event, { xForwardedHost: false }) !== website.host) {
    // A plain answer: a thrown error would render the cockpit's error page (and its login).
    setResponseStatus(event, 404)
    setResponseHeader(event, 'Content-Type', 'text/plain; charset=utf-8')
    return 'Not Found'
  }
  setResponseHeader(event, 'Cache-Control', 'no-store')
  const body = await readCapped(event, MAX_BODY)
  // A body that is too large is not read for its language either: German error page.
  const done = (page: 'danke' | 'fehler') =>
    sendRedirect(event, contactResultPath(body.length > MAX_BODY ? '' : body, page === 'danke'), 303)
  if (body.length > MAX_BODY) return done('fehler')
  if (isOrderForm(body)) return sendRedirect(event, orderResultPath(body, await placeOrder(event, body)), 303)
  const result = parseContactForm(body)
  // Bots get the normal answer, so they cannot tell that nothing was sent.
  if (result.kind === 'spam') return done('danke')
  if (result.kind === 'invalid') return done('fehler')
  if (!limiter.allow(clientIp(event), Math.floor(Date.now() / 1000))) return done('fehler')

  try {
    // Through Microsoft 365 or the server's sendmail, as set in ERP → Einstellungen.
    await useErp(event).mail(contactMail(result.form, website.contactTo, website.contactFrom))
  }
  catch (e) {
    console.error('[website contact] sending failed:', e)
    return done('fehler')
  }
  return done('danke')
})
