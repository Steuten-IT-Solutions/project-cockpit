import { AppOrderRepository } from '../../lib/erp/appOrders'
import { readCapped } from '../../lib/website/body'
import { ContactLimiter } from '../../lib/website/contact'
import { MAX_ORDER_BODY, orderMail, orderReceiptMail, orderResultPath, parseOrderForm, readOrderBody } from '../../lib/website/order'

// The order form of the club app on the company website (server/lib/website/order.ts). Like the
// contact form (kontakt.post.ts) it is a plain POST without session, answered with a redirect to a
// static page; Apache forwards only POST /vereins-app/bestellen/senden here.

/** Orders per hour; few in all, because each may store a logo of 5 MB in the database. */
const limiter = new ContactLimiter(5, 10)
/** Attempts per hour, valid or not, counted before a body of up to 6 MB is read into memory. */
const attempts = new ContactLimiter(15, 90)

export default defineEventHandler(async (event) => {
  const { host, contactTo, contactFrom } = useRuntimeConfig(event).website
  if (host === '' || getRequestHost(event, { xForwardedHost: false }) !== host) {
    setResponseStatus(event, 404)
    setResponseHeader(event, 'Content-Type', 'text/plain; charset=utf-8')
    return 'Not Found'
  }
  setResponseHeader(event, 'Cache-Control', 'no-store')
  const now = Math.floor(Date.now() / 1000)
  const done = (ok: boolean, lang?: string) => sendRedirect(event, orderResultPath(lang, ok), 303)
  if (!attempts.allow(clientIp(event), now)) return done(false)
  const body = await readCapped(event.node.req, MAX_ORDER_BODY)
  const form = body.length > MAX_ORDER_BODY ? null : await readOrderBody(body, getRequestHeader(event, 'content-type') ?? '')
  if (form === null) return done(false)
  const { lang } = form.fields
  const result = parseOrderForm(form.fields, form.logo)
  // Bots get the normal answer, so they cannot tell that nothing was stored.
  if (result.kind === 'spam') return done(true, lang)
  if (result.kind === 'invalid' || !limiter.allow(clientIp(event), now)) return done(false, lang)

  const erp = useErp(event)
  try {
    await new AppOrderRepository(erp.pool).create(result.order, result.logo, erp.now())
  }
  catch (e) {
    console.error('[website order] storing failed:', e)
    return done(false, lang)
  }
  // The order is stored and shown in the ERP, so a failing mail must not make the club order
  // again. Each mail on its own: one failing does not stop the other.
  for (const mail of [orderMail(result.order, result.logo, contactTo, contactFrom), orderReceiptMail(result.order, contactTo, contactFrom)]) {
    await erp.mail(mail).catch((e: unknown) => console.error('[website order] sending failed:', e))
  }
  return done(true, lang)
})
