import { BankRepository } from '../../../../lib/erp/bank'

export default defineEventHandler(async (event) => {
  await requireUser(event)
  const erp = useErp(event)
  if (!await new BankRepository(erp.pool).reopen(idParam(event), erp.now())) refuse('Die Buchung ist nicht beiseitegelegt.')
  return { message: 'Wieder offen.' }
})
