import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { APP_PRICES, APP_TERMS_VERSION, appOrderFromFields, proposeArticles, proposeCustomer } from '../../shared/lib/appOrders'
import { isOrderForm, orderMail, orderReceiptMail, orderResultPath, parseOrderForm } from '../../server/lib/website/order'

const fields = {
  form: 'order', club: 'Schützenverein Musterdorf e.V.', firstName: 'Erika', lastName: 'Muster', position: 'Kassiererin', email: 'erika@example.org', phone: '',
  street: 'Dorfstraße 1', postcode: '12345', city: 'Musterdorf', platform: 'wordpress', maintenanceMonths: '12', note: 'Bitte in Grün.', website: '', authorized: 'yes', terms: 'yes',
}
const body = (change: Record<string, string> = {}) => new URLSearchParams({ ...fields, ...change }).toString()

describe('order form of the club app', () => {
  it('reads a valid order with our prices', () => {
    const result = parseOrderForm(body({ setupCents: '1' }))
    expect(result).toEqual({ kind: 'ok', order: expect.objectContaining({
      club: fields.club, phone: null, language: 'de', maintenanceMonths: 12, setupCents: 60_000, maintenanceCents: 10_000, termsVersion: APP_TERMS_VERSION, note: 'Bitte in Grün.',
    }) })
    expect(parseOrderForm(body({ maintenanceMonths: '1', lang: 'en' }))).toMatchObject({ order: { maintenanceCents: 1_000, language: 'en' } })
  })

  it('needs both confirmations and every required field', () => {
    for (const change of [{ authorized: '' }, { terms: '' }, { club: ' ' }, { position: '' }, { email: 'x' }, { postcode: '1234' }, { platform: 'constructor' }, { maintenanceMonths: '3' }, { note: 'x'.repeat(2001) }]) {
      expect(parseOrderForm(body(change)).kind, JSON.stringify(change)).toBe('invalid')
    }
  })

  it('treats a filled honeypot as spam and refuses links in the fields', () => {
    expect(parseOrderForm(body({ website: 'x' })).kind).toBe('spam')
    expect(parseOrderForm(body({ club: 'Gewinn https://spam.example' })).kind).toBe('invalid')
  })

  it('tells order and contact form apart and answers in the language of the page', () => {
    expect(isOrderForm(body())).toBe(true)
    expect(isOrderForm('name=x')).toBe(false)
    expect(orderResultPath(body(), true)).toBe('/vereins-app/bestellen/danke/')
    expect(orderResultPath(body({ lang: 'en' }), false)).toBe('/en/club-app/order/error/')
  })

  it('writes both mails; the receipt leaves out the free text', () => {
    const order = appOrderFromFields({ ...fields, club: 'Verein\r\nBcc: x@example.org' }, null)
    if (typeof order === 'string') throw new Error(order)
    const mail = orderMail(order, 'info@example.com', 'noreply@example.com')
    expect(mail.subject).toBe('Neue Bestellung der Vereins-App: Verein Bcc: x@example.org')
    expect(mail.text).toContain('Bitte in Grün.')
    const receipt = orderReceiptMail(order, 'info@example.com', 'noreply@example.com')
    expect(receipt).toMatchObject({ to: 'erika@example.org', replyTo: 'info@example.com' })
    expect(receipt.text).toContain('600,00\u00a0€')
    expect(receipt.text).not.toContain('Grün')
    expect(orderReceiptMail({ ...order, language: 'en' }, 'a@b.de', 'c@d.de').text).toContain('€100.00 per year')
  })

  it('proposes articles and an existing customer', () => {
    const articles = [{ id: 1, name: 'Einführung Kompanie App', intervalMonths: null }, { id: 2, name: 'Wartung Jährlich', intervalMonths: 12 }, { id: 3, name: 'Wartung Monatlich', intervalMonths: 1 }]
    expect(proposeArticles(articles, 1)).toEqual({ setupArticleId: 1, maintenanceArticleId: 3 })
    expect(proposeArticles([], 12)).toEqual({ setupArticleId: null, maintenanceArticleId: null })
    const customers = [{ id: 7, name: 'Anderer', email: 'ERIKA@example.org' }, { id: 8, name: 'schützenverein musterdorf e.v.', email: null }]
    expect(proposeCustomer(customers, fields)).toBe(8)
    expect(proposeCustomer(customers.slice(0, 1), fields)).toBe(7)
    expect(proposeCustomer([], fields)).toBeNull()
  })
})

describe('texts on the website', () => {
  const page = (path: string) => readFileSync(join(import.meta.dirname, '../../../website', path, 'index.html'), 'utf8').replaceAll('&nbsp;', ' ')
  const de = (cents: number) => `${cents / 100} €`
  const en = (cents: number) => `€${cents / 100}`

  it.each(['vereins-app', 'vereins-app/bestellen', 'vereins-app/bedingungen'])('shows our prices on /%s/', (path) => {
    for (const cents of Object.values(APP_PRICES)) expect(page(path)).toContain(de(cents))
  })
  it.each(['en/club-app', 'en/club-app/order', 'en/club-app/terms'])('shows our prices on /%s/', (path) => {
    for (const cents of Object.values(APP_PRICES)) expect(page(path)).toContain(en(cents))
  })
  it('names the version of the terms', () => {
    const [y, m, d] = APP_TERMS_VERSION.split('-')
    expect(page('vereins-app/bedingungen')).toContain(`Stand: ${d}.${m}.${y}`)
  })
})
