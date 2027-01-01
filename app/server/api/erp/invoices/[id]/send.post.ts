import { textFor } from '#shared/lib/erp'
import { DOCUMENT_NAMES, mailSubject } from '#shared/lib/language'
import { addressee } from '#shared/lib/personName'
import { documentMail, paymentOf } from '../../../../lib/erp/documentMail'
import { InvoiceRepository } from '../../../../lib/erp/invoices'
import { recipient, sendDocument } from '../../../../lib/erp/sending'

// Sends the issued PDF (ZUGFeRD: the XML is inside, so one attachment is the whole
// e-invoice; a second XML file could be booked twice by the customer's software).
export default defineEventHandler(async (event) => {
  await requireUser(event)
  const erp = useErp(event)
  const repository = new InvoiceRepository(erp.pool)
  const id = idParam(event)
  const body = await readObject(event)
  return erpAction(async () => {
    const invoice = await repository.find(id, erp.today())
    if (invoice === null) refuse('Die Rechnung existiert nicht.')
    const file = await repository.file(id, 'pdf')
    if (invoice.status !== 'final' || file === null) refuse('Bitte schreibe die Rechnung zuerst fest.')
    if (invoice.retracted) refuse('Das Dokument ist zurückgezogen und kann nicht mehr verschickt werden.')
    const to = recipient(body.to, invoice.customerEmail)
    const [settings, customer] = await Promise.all([erp.master.settings(), erp.master.customer(invoice.customerId)])
    const document = invoice.type !== '381' ? 'invoice' : invoice.correction ? 'correction' : 'cancellation'
    // Sender and text are shared by cancellations and corrections.
    const kind = invoice.type === '381' ? 'cancellation' : 'invoice'
    // Text and subject in the language the invoice was issued in; the message below is the cockpit's (German).
    const language = invoice.language
    const mail = documentMail(textFor(settings, kind, language), { kind: document, language, number: file.number, issueDate: invoice.issueDate, grossCents: invoice.grossCents, dueDate: invoice.dueDate,
      // {anrede}: greets the customer's person as stored now (the invoice itself keeps its frozen address).
      person: customer === null ? null : addressee(customer),
      payment: paymentOf(invoice), reference: invoice.precedingNumber }, settings, erp.today())
    await sendDocument(erp.mail, settings, kind, to, mailSubject(language, document, file.number, settings?.name ?? ''), mail, [{ filename: `${file.number}.pdf`, contentType: 'application/pdf', content: file.content }])
    await repository.event(erp.pool, id, 'sent', to, erp.now())
    return { message: `${DOCUMENT_NAMES.de[document]} ${file.number} an ${to} gesendet.` }
  })
})
