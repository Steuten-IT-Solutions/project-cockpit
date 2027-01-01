import { cleanText, linesFromForm } from '#shared/lib/erp'
import { InvoiceRepository } from '../../../../lib/erp/invoices'

// Saves the draft of a Stornorechnung or Rechnungskorrektur: its reason and, for a correction, the
// positions. Whether they fit the invoice is checked for the preview and on finalizing, so that
// half-finished changes can be saved.
export default defineEventHandler(async (event) => {
  await requireUser(event)
  const erp = useErp(event)
  const body = await readObject(event)
  // The tax treatment is the invoice's own; finalizing refuses VAT for a small business.
  const lines = linesFromForm(body.lines, false)
  if (typeof lines === 'string') refuse(lines)
  if (!await new InvoiceRepository(erp.pool).updateCreditDraft(idParam(event), lines, cleanText(body.reason, 300), erp.now())) {
    refuse('Nur Entwürfe können geändert werden.')
  }
  return { message: 'Entwurf gespeichert.' }
})
