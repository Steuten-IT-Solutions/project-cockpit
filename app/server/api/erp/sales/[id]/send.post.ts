import { mailText, textFor } from '#shared/lib/erp'
import { DOCUMENT_NAMES, mailSubject } from '#shared/lib/language'
import { addressee } from '#shared/lib/personName'
import { SalesRepository, termsFileName } from '../../../../lib/erp/sales'
import { recipient, sendDocument } from '../../../../lib/erp/sending'

export default defineEventHandler(async (event) => {
  await requireUser(event)
  const erp = useErp(event)
  const repository = new SalesRepository(erp.pool)
  const id = idParam(event)
  const body = await readObject(event)
  return erpAction(async () => {
    const doc = await repository.find(id)
    const file = await repository.file(id)
    if (doc === null || file === null) refuse('Bitte stelle das Dokument zuerst aus.')
    const terms = await repository.terms(id, erp.engine, erp.master)
    const to = recipient(body.to, doc.customerEmail)
    const [settings, customer] = await Promise.all([erp.master.settings(), erp.master.customer(doc.customerId)])
    const kind = doc.kind
    // Text and subject in the language the document was issued in; the message below is the cockpit's (German).
    const text = mailText(textFor(settings, kind, doc.language), { kind, language: doc.language, number: file.number, grossCents: doc.grossCents, dueDate: doc.validUntil, sender: settings?.contactName ?? settings?.name ?? '',
      person: customer === null ? null : addressee(customer) })
    const label = DOCUMENT_NAMES.de[kind]
    await sendDocument(erp.mail, settings, kind, to, mailSubject(doc.language, kind, file.number, settings?.name ?? ''), text, [{ filename: `${file.number}.pdf`, contentType: 'application/pdf', content: file.content },
      ...(terms === null ? [] : [{ filename: termsFileName(terms.date), contentType: 'application/pdf', content: terms.content }])])
    return { message: `${label} ${file.number} an ${to} gesendet${terms === null ? '' : ' (mit AGB)'}.` }
  })
})
