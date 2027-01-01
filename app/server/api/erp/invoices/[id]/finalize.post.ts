import { InvoiceRepository } from '../../../../lib/erp/invoices'
import { checkBeforeFinalize, checkSummary } from '../../../../lib/erp/vatIdCheck'

export default defineEventHandler(async (event) => {
  const user = await requireUser(event)
  const erp = useErp(event)
  const id = idParam(event)
  const invoices = new InvoiceRepository(erp.pool)
  // A business customer in another EU state: its VAT id is confirmed by the BZSt first, and the
  // answer is noted in the invoice's history (lib/erp/vatIdCheck.ts).
  const settings = await erp.master.settings()
  const vat = await checkBeforeFinalize(erp.pool, id, settings?.vatId ?? null,
    { userId: user.id, now: erp.now(), url: useRuntimeConfig(event).erp.vatCheckUrl })
  if (vat?.check) await invoices.event(erp.pool, id, 'vat-check', checkSummary(vat.check), erp.now())
  if (vat?.refusal) refuse(vat.refusal)
  const number = await erpAction(() => invoices.finalize(id, erp.engine, erp.master, erp.today(), erp.now()))
  const document = await invoices.find(id, erp.today())
  const name = document?.type !== '381' ? 'Rechnung' : document.correction ? 'Rechnungskorrektur' : 'Stornorechnung'
  return { number, message: `${name} ${number} festgeschrieben.${vat?.warning ? ` ${vat.warning}` : ''}` }
})
