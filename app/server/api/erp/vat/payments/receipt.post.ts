import { euro } from '#shared/lib/erp'
import { isVatPaymentAccount, periodLabel } from '#shared/lib/vat'
import { incomingType } from '../../../../lib/erp/files'
import { invoiceText } from '../../../../lib/erp/ocr'
import { readReceipt, VatError, VatRepository } from '../../../../lib/erp/vat'

// Upload of a transfer confirmation (PDF or photo from the banking app), multipart field "file".
// With "paymentId" it is attached to that payment. Otherwise it notes a new payment for "period":
// the amount and the day are read from the file's text; if they are not clear, nothing is stored
// and the user notes the payment by hand (and can attach the file to it afterwards).
export default defineEventHandler(async (event) => {
  const user = await requireUser(event)
  const erp = useErp(event)
  const parts = await readMultipartFormData(event) ?? []
  const field = (name: string) => parts.find(p => p.name === name && p.filename === undefined)?.data.toString('utf8') ?? ''
  const file = parts.find(p => p.name === 'file' && p.filename !== undefined)
  if (file === undefined || file.data.length === 0) refuse('Bitte die Überweisungsbestätigung wählen.')
  if (file.data.length > 7_500_000) refuse('Die Datei darf höchstens 7,5 MB groß sein.')
  const type = incomingType(file.data)
  if (type === null || type === 'application/xml') refuse('Erlaubt sind PDF-Dateien und Fotos (PNG, JPEG).')
  const receipt = { name: (file.filename ?? 'ueberweisung').slice(0, 190), type, content: file.data }
  const vat = new VatRepository(erp.pool)

  const paymentId = Number(field('paymentId'))
  if (field('paymentId') !== '') {
    if (!Number.isInteger(paymentId) || !await vat.attachReceipt(paymentId, receipt)) refuse('Diese Zahlung gibt es nicht mehr.')
    return { message: 'Überweisungsbestätigung angehängt.' }
  }

  const period = field('period')
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(period)) refuse('Ungültiger Monat.')
  const paidFrom = field('paidFrom') || 'business'
  if (!isVatPaymentAccount(paidFrom)) refuse('Unbekanntes Konto.')
  const month = (await vat.year(Number(period.slice(0, 4)))).months.find(m => m.period === period)
  if (month === undefined) refuse('Für diesen Monat gibt es keine Voranmeldung.')
  const { text, problem } = await invoiceText(file.data, type)
  const read = readReceipt(text, month.payment.openCents, period, erp.today())
  if (read.otherPeriod !== null) refuse(`Laut Verwendungszweck gehört diese Überweisung zu ${periodLabel(read.otherPeriod)}. Bitte dort hochladen.`)
  if (read.amountCents === null || read.paidOn === null) {
    const missing = [read.amountCents === null ? 'den Betrag' : null, read.paidOn === null ? 'das Datum' : null].filter(Boolean).join(' und ')
    refuse(`In der Bestätigung habe ich ${missing} nicht sicher erkannt${problem ? ` (${problem})` : ''}. Bitte die Zahlung unten von Hand vermerken und die Bestätigung danach anhängen.`)
  }
  try {
    await vat.addPayment({ period, paidOn: read.paidOn, amountCents: read.amountCents, paidFrom, note: null }, user.id, erp.now(), receipt)
  }
  catch (e) {
    if (e instanceof VatError) refuse(e.message)
    throw e
  }
  const left = month.payment.openCents - read.amountCents
  return {
    message: `Zahlung von ${euro(read.amountCents)} am ${read.paidOn.split('-').reverse().join('.')} für ${periodLabel(period)} vermerkt`
      + (left > 0 ? `; offen bleiben ${euro(left)}.` : left < 0 ? `; das sind ${euro(-left)} mehr als fällig.` : '.'),
  }
})
