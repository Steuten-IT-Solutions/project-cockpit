import { readCapped } from '../../lib/website/body'
import { ContactLimiter, contactMail, contactResultPath, MAX_BODY, parseContactForm } from '../../lib/website/contact'

// The contact form of the company website. The website itself is static HTML that Apache
// serves from website/ on www; only POST /kontakt/senden is forwarded here (bin/server-setup.sh,
// step "website"). No session, no JSON: the browser posts the form and gets redirected to a
// static page, so the site needs no JavaScript.

/** One limiter for the whole process (see ContactLimiter: memory only, reset on restart). */
const limiter = new ContactLimiter()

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
  const body = (await readCapped(event.node.req, MAX_BODY)).toString('utf8')
  // A body that is too large is not read for its language either: German error page.
  const done = (page: 'danke' | 'fehler') =>
    sendRedirect(event, contactResultPath(body.length > MAX_BODY ? '' : body, page === 'danke'), 303)
  if (body.length > MAX_BODY) return done('fehler')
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
