import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { APP_PRICES, APP_TERMS_VERSION, APP_WEBSITE_LATER, appOrderFromFields, maintenanceText, proposeArticles, proposeCustomer } from '../../shared/lib/appOrders'
import { logoType, MAX_LOGO, orderMail, orderReceiptMail, orderRejectedMail, orderResultPath, parseOrderForm, readOrderBody } from '../../server/lib/website/order'

const fields = {
  club: 'Schützenverein Musterdorf e.V.', firstName: 'Erika', lastName: 'Muster', position: 'Kassiererin', email: 'erika@example.org', phone: '',
  street: 'Dorfstraße 1', postcode: '12345', city: 'Musterdorf', platform: 'wordpress', maintenanceMonths: '12', note: 'Bitte in Grün.', website: '', authorized: 'yes', terms: 'yes',
}
const order = (change: Record<string, string> = {}, logo: Buffer | null = null) => parseOrderForm({ ...fields, ...change }, logo)
const PNG = Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0])

describe('order form of the club app', () => {
  it('reads a valid order with our prices', () => {
    const result = order({ setupCents: '1' })
    expect(result).toEqual({ kind: 'ok', logo: null, order: expect.objectContaining({
      club: fields.club, phone: null, language: 'de', maintenanceMonths: 12, setupCents: 60_000, maintenanceCents: 10_000, termsVersion: APP_TERMS_VERSION, note: 'Bitte in Grün.',
    }) })
    expect(order({ maintenanceMonths: '1', lang: 'en' })).toMatchObject({ order: { maintenanceCents: 1_000, language: 'en' } })
  })

  it('takes the prices of the chosen offer', () => {
    expect(order()).toMatchObject({ order: { offer: 'app' } })
    expect(order({ offer: 'website' })).toMatchObject({ order: { offer: 'website', setupCents: 60_000, maintenanceCents: 10_000 } })
    expect(order({ offer: 'both' })).toMatchObject({ order: { offer: 'both', setupCents: 100_000, maintenanceCents: 20_000 } })
    expect(order({ offer: 'both', maintenanceMonths: '1' })).toMatchObject({ order: { maintenanceCents: 2_000 } })
    expect(order({ offer: 'constructor' }).kind).toBe('invalid')
  })

  it('names the offer in the mails', () => {
    const both = order({ offer: 'both' })
    if (both.kind !== 'ok') throw new Error(both.kind)
    const mail = orderMail(both.order, null, 'a@b.de', 'c@d.de')
    expect(mail.subject).toBe('Neue Bestellung des Kombipakets aus Vereins-App und Vereins-Webseite: Schützenverein Musterdorf e.V.')
    expect(mail.text).toContain('Angebot:    Kombipaket aus App und Webseite')
    expect(orderReceiptMail(both.order, 'a@b.de', 'c@d.de').text).toContain('1.000,00\u00a0€')
    expect(orderRejectedMail({ ...both.order, offer: 'website' }, '', 'a@b.de', 'c@d.de').subject).toBe('Ihre Bestellung der Vereins-Webseite')
    expect(orderReceiptMail({ ...both.order, offer: 'website', language: 'en' }, 'a@b.de', 'c@d.de').text).toContain('the club website order for')
  })

  it('takes an order without maintenance after the first year', () => {
    const result = order({ maintenanceMonths: '0' })
    expect(result).toMatchObject({ order: { maintenanceMonths: null, maintenanceCents: 0, setupCents: 60_000 } })
    if (result.kind !== 'ok') return
    expect(maintenanceText(result.order)).toBe('keine nach dem ersten Jahr')
    expect(orderReceiptMail(result.order, 'a@b.de', 'c@d.de').text).toContain('keine weitere Wartung gewählt, sie endet deshalb nach dem ersten Jahr.')
    expect(orderReceiptMail({ ...result.order, language: 'en' }, 'a@b.de', 'c@d.de').text).toContain('no further maintenance, so it ends after the first year.')
  })

  it('takes the colors only when the club chose them', () => {
    const colors = { mainColor: '#2E6B3F', accentColor: '#ffffff' }
    expect(order({ ...colors, colors: 'chosen' })).toMatchObject({ order: { mainColor: '#2e6b3f', accentColor: '#ffffff' } })
    expect(order({ ...colors, colors: 'later' })).toMatchObject({ order: { mainColor: null, accentColor: null } })
    expect(order({ mainColor: 'red;x', colors: 'chosen' }).kind).toBe('invalid')
  })

  it('recognizes the logo by its content', () => {
    expect(order({}, PNG)).toMatchObject({ kind: 'ok', logo: { type: 'image/png' } })
    expect(logoType(Buffer.from([0xFF, 0xD8, 0xFF, 0xE0]))).toBe('image/jpeg')
    expect(logoType(Buffer.from('RIFF1234WEBPVP8 '))).toBe('image/webp')
    expect(logoType(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'))).toBe('image/svg+xml')
    expect(order({}, Buffer.from('<html><svg></svg></html>')).kind).toBe('invalid')
    expect(order({}, Buffer.concat([PNG, Buffer.alloc(MAX_LOGO)])).kind).toBe('invalid')
  })

  it('reads the form as the browser sends it, with and without a logo', async () => {
    const read = async (file: Blob, name: string) => {
      const form = new FormData()
      form.set('club', 'Schützenverein')
      form.set('logo', file, name)
      const request = new Response(form)
      return readOrderBody(Buffer.from(await request.arrayBuffer()), request.headers.get('content-type')!)
    }
    expect(await read(new Blob([]), '')).toMatchObject({ fields: { club: 'Schützenverein' }, logo: null })
    expect(await read(new Blob([PNG]), 'logo.png')).toEqual({ fields: { club: 'Schützenverein' }, logo: PNG })
    expect(await readOrderBody(Buffer.from('x'), 'multipart/form-data')).toBeNull()
  })

  it('needs both confirmations and every required field', () => {
    for (const change of [{ authorized: '' }, { terms: '' }, { club: ' ' }, { position: '' }, { email: 'x' }, { postcode: '1234' }, { platform: 'constructor' }, { maintenanceMonths: '3' }, { maintenanceMonths: '' }, { note: 'x'.repeat(2001) }]) {
      expect(order(change).kind, JSON.stringify(change)).toBe('invalid')
    }
  })

  it('treats a filled honeypot as spam and refuses links in the fields', () => {
    expect(order({ website: 'x' }).kind).toBe('spam')
    expect(order({ club: 'Gewinn https://spam.example' }).kind).toBe('invalid')
  })

  it('answers in the language of the page', () => {
    expect(orderResultPath(undefined, true)).toBe('/vereins-app/bestellen/danke/')
    expect(orderResultPath('en', false)).toBe('/en/club-app/order/error/')
  })

  it('writes both mails; the receipt leaves out the free text', () => {
    const order = appOrderFromFields({ ...fields, club: 'Verein\r\nBcc: x@example.org' }, null)
    if (typeof order === 'string') throw new Error(order)
    const mail = orderMail(order, { data: PNG, type: 'image/png' }, 'info@example.com', 'noreply@example.com')
    expect(mail.subject).toBe('Neue Bestellung der Vereins-App: Verein Bcc: x@example.org')
    expect(mail.text).toContain('Bitte in Grün.')
    expect(mail.text).toContain('PNG, im ERP bei der Bestellung')
    const receipt = orderReceiptMail(order, 'info@example.com', 'noreply@example.com')
    expect(receipt).toMatchObject({ to: 'erika@example.org', replyTo: 'info@example.com' })
    expect(receipt.text).toContain('600,00\u00a0€')
    expect(receipt.text).not.toContain('Grün')
    expect(orderReceiptMail({ ...order, language: 'en' }, 'a@b.de', 'c@d.de').text).toContain('€100.00 per year')
  })

  it('tells the club about a rejection, with the reason only if there is one', () => {
    const order = { language: 'de' as const, offer: 'app' as const, club: 'Musikverein', email: 'max@example.org' }
    const mail = orderRejectedMail(order, 'Wir sind bis März ausgebucht.', 'info@example.com', 'noreply@example.com')
    expect(mail).toMatchObject({ to: 'max@example.org', replyTo: 'info@example.com', subject: 'Ihre Bestellung der Vereins-App' })
    expect(mail.text).toContain('Ihnen entstehen keine Kosten.\n\nWir sind bis März ausgebucht.\n\nBei Fragen')
    expect(orderRejectedMail(order, '', 'a@b.de', 'c@d.de').text).toContain('Ihnen entstehen keine Kosten.\n\nBei Fragen')
    // Club names often end in "e.V.": no mail may show two full stops.
    for (const language of ['de', 'en'] as const) {
      const club = appOrderFromFields({ ...fields, club: 'Musikverein e.V.', language }, null)
      if (typeof club === 'string') throw new Error(club)
      expect(club.language).toBe(language)
      expect(orderRejectedMail(club, '', 'a@b.de', 'c@d.de').text).not.toContain('..')
      expect(orderReceiptMail(club, 'a@b.de', 'c@d.de').text).not.toContain('..')
      // Sent from noreply@: the text names the address for questions.
      expect(orderRejectedMail(club, '', 'a@b.de', 'c@d.de').text).toContain(' a@b.de.')
      expect(orderReceiptMail(club, 'a@b.de', 'c@d.de').text).toContain(' a@b.de.')
    }
    expect(orderRejectedMail({ ...order, language: 'en' }, '', 'a@b.de', 'c@d.de').text).toContain('we cannot accept it. No contract')
  })

  it('proposes articles and an existing customer', () => {
    const articles = [{ id: 1, name: 'Einführung Kompanie App', intervalMonths: null }, { id: 2, name: 'Wartung Jährlich', intervalMonths: 12 }, { id: 3, name: 'Wartung Monatlich', intervalMonths: 1 }]
    const more = [...['Webseite', 'Kombipaket'].flatMap((name, i) => [
      { id: 10 * i + 11, name: `Einführung ${name} inkl. 1 Jahr Wartung`, intervalMonths: null }, { id: 10 * i + 12, name: `Wartung ${name} jährlich`, intervalMonths: 12 },
    ]), ...articles]
    expect(proposeArticles(more, 12, 'app')).toEqual({ setupArticleId: 1, maintenanceArticleId: 2 })
    expect(proposeArticles(more, 12, 'website')).toEqual({ setupArticleId: 11, maintenanceArticleId: 12 })
    expect(proposeArticles(more, null, 'both')).toEqual({ setupArticleId: 21, maintenanceArticleId: 22 })
    expect(proposeArticles(articles, 12, 'website')).toEqual({ setupArticleId: null, maintenanceArticleId: null })
    expect(proposeArticles(articles, 1, 'app')).toEqual({ setupArticleId: 1, maintenanceArticleId: 3 })
    // Without maintenance the yearly article stands for the first, included year.
    expect(proposeArticles(articles, null, 'app')).toEqual({ setupArticleId: 1, maintenanceArticleId: 2 })
    expect(proposeArticles([], 12, 'app')).toEqual({ setupArticleId: null, maintenanceArticleId: null })
    const customers = [{ id: 7, name: 'Anderer', email: 'ERIKA@example.org' }, { id: 8, name: 'schützenverein musterdorf e.v.', email: null }]
    expect(proposeCustomer(customers, fields)).toBe(8)
    expect(proposeCustomer(customers.slice(0, 1), fields)).toBe(7)
    expect(proposeCustomer([], fields)).toBeNull()
  })
})

describe('texts on the website', () => {
  const page = (path: string) => readFileSync(join(import.meta.dirname, '../../../website', path, 'index.html'), 'utf8').replaceAll('&nbsp;', ' ')
  const amounts = Object.values(APP_PRICES).flatMap(p => Object.values(p))
  const de = (cents: number) => `${(cents / 100).toLocaleString('de-DE')} €`
  const en = (cents: number) => `€${(cents / 100).toLocaleString('en')}`

  it.each(['vereins-app', 'vereins-app/bestellen', 'vereins-app/bedingungen'])('shows our prices on /%s/', (path) => {
    for (const cents of amounts) expect(page(path)).toContain(de(cents))
  })
  it.each(['en/club-app', 'en/club-app/order', 'en/club-app/terms'])('shows our prices on /%s/', (path) => {
    for (const cents of amounts) expect(page(path)).toContain(en(cents))
  })
  it('shows the price for adding the website later', () => {
    expect(page('vereins-app')).toContain(`später für einmalig ${de(APP_WEBSITE_LATER)}`)
    expect(page('en/club-app')).toContain(`later for ${en(APP_WEBSITE_LATER)} one-off`)
  })
  it('names the version of the terms', () => {
    const [y, m, d] = APP_TERMS_VERSION.split('-')
    expect(page('vereins-app/bedingungen')).toContain(`Stand: ${d}.${m}.${y}`)
  })
})
