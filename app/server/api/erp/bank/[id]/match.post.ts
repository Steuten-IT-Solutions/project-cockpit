import { euro } from '#shared/lib/erp'
import { BankRepository } from '../../../../lib/erp/bank'

// Assigns a booking to the invoice it paid: an incoming invoice (invoiceId) becomes paid on the
// booking day; an own invoice (outgoingId) gets the credit as a payment of the customer.
export default defineEventHandler(async (event) => {
  await requireUser(event)
  const erp = useErp(event)
  const body = await readObject(event)
  const isId = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v > 0
  const bank = new BankRepository(erp.pool)
  const { invoiceId, outgoingId } = body
  if (isId(outgoingId)) {
    const done = await erpAction(() => bank.matchOutgoing(idParam(event), outgoingId, erp.now()))
    const rest = done.openCents > 0 ? ` Offen sind noch ${euro(done.openCents)}.` : ' Die Rechnung ist damit bezahlt.'
    if (done.byHand) return { message: 'Zugeordnet. Die Zahlung hattest du schon von Hand erfasst, sie zählt nur einmal.' }
    return { message: `Zugeordnet und als Zahlung eingetragen${done.skontoCents > 0 ? `, mit ${euro(done.skontoCents)} Skonto` : ''}.${rest}` }
  }
  if (!isId(invoiceId)) refuse('Bitte eine Rechnung wählen.')
  await erpAction(() => bank.match(idParam(event), invoiceId, erp.now()))
  return { message: 'Zugeordnet. Die Rechnung ist als bezahlt markiert.' }
})
