import { BankRepository } from '../../../../lib/erp/bank'

// Undoes an assignment; the invoice is open again (a private booking is dropped again).
export default defineEventHandler(async (event) => {
  await requireUser(event)
  const erp = useErp(event)
  await erpAction(() => new BankRepository(erp.pool).unmatch(idParam(event), erp.now()))
  return { message: 'Zuordnung gelöst. Die Rechnung ist wieder offen.' }
})
