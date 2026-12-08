import { parseAmount } from '#shared/lib/costs'
import { cleanText, euro, isoDate, openAmount } from '#shared/lib/erp'
import { skontoCents } from '#shared/lib/paymentTerms'
import { InvoiceRepository } from '../../../../lib/erp/invoices'

// A payment received (bank statement). Part payments are fine; the invoice counts as
// paid once the payments, the Skonto deducted and any Rechnungskorrekturen cover the gross amount.
export default defineEventHandler(async (event) => {
  await requireUser(event)
  const erp = useErp(event)
  const repository = new InvoiceRepository(erp.pool)
  const id = idParam(event)
  const body = await readObject(event)
  const invoice = await repository.find(id, erp.today())
  if (invoice === null || invoice.status !== 'final' || invoice.type !== '380') refuse('Zahlungen gibt es nur zu festgeschriebenen Rechnungen.')
  const paidOn = isoDate(body.paidOn)
  if (paidOn === null) refuse('Bitte das Datum des Zahlungseingangs angeben.')
  const amountCents = parseAmount(String(body.amount ?? ''))
  if (amountCents === null || amountCents === 0) refuse('Der Betrag muss ein Betrag wie 49,90 sein.')
  // Skonto the customer deducted: only on an invoice that offers it, at most once and at most
  // what it offers, and it must not settle more than is still open after the payment.
  const skontoText = String(body.skonto ?? '').trim()
  const skontoPaid = skontoText === '' ? 0 : parseAmount(skontoText)
  if (skontoPaid === null) refuse('Das Skonto muss ein Betrag wie 12,38 sein.')
  if (skontoPaid > 0) {
    if (invoice.skontoBp === null) refuse('Diese Rechnung bietet kein Skonto.')
    if (invoice.skontoPaidCents > 0) refuse('Skonto wurde zu dieser Rechnung bereits abgezogen.')
    if (skontoPaid > skontoCents(invoice.grossCents, invoice.skontoBp)) refuse(`Das Skonto ist höher als die angebotenen ${euro(skontoCents(invoice.grossCents, invoice.skontoBp))}.`)
    if (skontoPaid > Math.max(0, openAmount(invoice) - amountCents)) refuse('Zahlung und Skonto zusammen sind höher als der offene Betrag.')
  }
  await repository.addPayment(id, { paidOn, amountCents, skontoCents: skontoPaid, note: cleanText(body.note, 255) }, erp.now())
  return { message: 'Zahlung erfasst.' }
})
