import { euerEntryFromInput } from '#shared/lib/euer'
import { EuerRepository } from '../../../../lib/erp/euer'

// Adds an amount by hand to a line of the EÜR.
export default defineEventHandler(async (event) => {
  const user = await requireUser(event)
  const erp = useErp(event)
  const input = euerEntryFromInput(await readObject(event), Number(erp.today().slice(0, 4)))
  if (typeof input === 'string') refuse(input)
  await new EuerRepository(erp.pool).addEntry(input, user.id, erp.now())
  return { message: 'Eingetragen.' }
})
