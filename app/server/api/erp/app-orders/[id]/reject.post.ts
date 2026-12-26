import { MAX_REJECT_REASON } from '#shared/lib/appOrders'
import { AppOrderRepository } from '../../../../lib/erp/appOrders'
import { InvoiceError } from '../../../../lib/erp/invoices'
import { orderRejectedMail } from '../../../../lib/website/order'

/** Rejects an order. The club always gets a mail, with the reason if one was entered. */
export default defineEventHandler(async (event) => {
  await requireUser(event)
  const erp = useErp(event)
  const id = idParam(event)
  const { reason: entered } = await readObject(event)
  const reason = typeof entered === 'string' ? entered.replace(/\r\n?/g, '\n').trim() : ''
  if (reason.length > MAX_REJECT_REASON) refuse(`Die Begründung darf höchstens ${MAX_REJECT_REASON} Zeichen lang sein.`)
  const { contactTo, contactFrom } = useRuntimeConfig(event).website
  await erpAction(() => new AppOrderRepository(erp.pool).reject(id, erp.now(), async (order) => {
    try {
      await erp.mail(orderRejectedMail(order, reason, contactTo, contactFrom))
    }
    catch (e) {
      console.error('[app orders] sending the rejection failed:', e)
      throw new InvoiceError('Die Absage konnte nicht verschickt werden. Die Bestellung bleibt offen, bitte versuch es später noch einmal.')
    }
  }))
  return { message: 'Abgelehnt. Die Absage ist per E-Mail an den Verein verschickt.' }
})
