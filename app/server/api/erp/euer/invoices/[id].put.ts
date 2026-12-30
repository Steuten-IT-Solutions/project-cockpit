import { EUER_INVOICE_LINES, isEuerLine } from '#shared/lib/euer'
import { EuerRepository } from '../../../../lib/erp/euer'

// Moves an incoming invoice to another line of the EÜR; an empty line returns to its category's.
export default defineEventHandler(async (event) => {
  await requireUser(event)
  const erp = useErp(event)
  const { line } = await readObject(event)
  const chosen = line === '' || line === null || line === undefined ? null : isEuerLine(line) && EUER_INVOICE_LINES.includes(line) ? line : refuse('Bitte eine Zeile wählen.')
  if (!await new EuerRepository(erp.pool).setLine(idParam(event), chosen, erp.now())) refuse('Diese Eingangsrechnung gibt es nicht.')
  return { message: 'Zugeordnet.' }
})
