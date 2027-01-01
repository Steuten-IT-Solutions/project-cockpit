import { textFor } from '#shared/lib/erp'
import { DOCUMENT_NAMES, mailSubject } from '#shared/lib/language'
import { addressee } from '#shared/lib/personName'
import { documentMail } from '../../../../lib/erp/documentMail'
import { SalesRepository, termsFileName, WITHDRAWAL_FILE_NAME } from '../../../../lib/erp/sales'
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
    const withdrawal = await repository.storedWithdrawal(id)
    const to = recipient(body.to, doc.customerEmail)
    const [settings, customer] = await Promise.all([erp.master.settings(), erp.master.customer(doc.customerId)])
    const kind = doc.kind
    // Text and subject in the language the document was issued in; the message below is the cockpit's (German).
    const mail = documentMail(textFor(settings, kind, doc.language), { kind, language: doc.language, number: file.number, issueDate: doc.issueDate, grossCents: doc.grossCents, dueDate: doc.validUntil,
      person: customer === null ? null : addressee(customer), payment: null, reference: doc.quoteNumber, deliveryDate: doc.deliveryDate, terms: terms !== null, withdrawal: withdrawal !== null }, settings, erp.today())
    const label = DOCUMENT_NAMES.de[kind]
    await sendDocument(erp.mail, settings, kind, to, mailSubject(doc.language, kind, file.number, settings?.name ?? ''), mail, [{ filename: `${file.number}.pdf`, contentType: 'application/pdf', content: file.content },
      ...(terms === null ? [] : [{ filename: termsFileName(terms.date), contentType: 'application/pdf', content: terms.content }]),
      ...(withdrawal === null ? [] : [{ filename: WITHDRAWAL_FILE_NAME, contentType: 'application/pdf', content: withdrawal }])])
    const extras = [terms === null ? null : 'AGB', withdrawal === null ? null : 'Widerrufsbelehrung'].filter(v => v !== null)
    return { message: `${label} ${file.number} an ${to} gesendet${extras.length === 0 ? '' : ` (mit ${extras.join(' und ')})`}.` }
  })
})
