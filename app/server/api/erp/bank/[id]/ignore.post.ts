import { cleanText } from '#shared/lib/erp'
import { BankRepository } from '../../../../lib/erp/bank'

// Sets a booking of the business account aside: it needs no incoming invoice (e.g. account fees).
export default defineEventHandler(async (event) => {
  await requireUser(event)
  const erp = useErp(event)
  const reason = cleanText((await readObject(event)).reason, 255)
  if (reason === null) refuse('Bitte einen Grund angeben, z. B. „Kontoführungsgebühr“ oder „Umbuchung“.')
  if (!await new BankRepository(erp.pool).ignore(idParam(event), reason, erp.now())) refuse('Die Buchung ist nicht offen.')
  return { message: 'Beiseitegelegt.' }
})
