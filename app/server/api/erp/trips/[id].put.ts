import { tripFromInput } from '#shared/lib/trips'
import { TripRepository } from '../../../lib/erp/trips'

// Corrects a trip.
export default defineEventHandler(async (event) => {
  await requireUser(event)
  const erp = useErp(event)
  const input = tripFromInput(await readObject(event), erp.today())
  if (typeof input === 'string') refuse(input)
  const repository = new TripRepository(erp.pool)
  const problem = await repository.customerProblem(input)
  if (problem !== null) refuse(problem)
  if (!await repository.update(idParam(event), input, erp.now())) refuse('Diese Fahrt gibt es nicht mehr.')
  return { message: 'Gespeichert.' }
})
