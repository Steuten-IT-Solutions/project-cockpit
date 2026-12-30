import { euro } from '#shared/lib/erp'
import { tripCents, tripFromInput } from '#shared/lib/trips'
import { TripRepository } from '../../../lib/erp/trips'

// Records a business trip with the private car.
export default defineEventHandler(async (event) => {
  const user = await requireUser(event)
  const erp = useErp(event)
  const input = tripFromInput(await readObject(event), erp.today())
  if (typeof input === 'string') refuse(input)
  const repository = new TripRepository(erp.pool)
  const problem = await repository.customerProblem(input)
  if (problem !== null) refuse(problem)
  const id = await repository.create(input, user.id, erp.now())
  return { id, message: `Fahrt eingetragen: ${euro(tripCents(input.metres))}.` }
})
