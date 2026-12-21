import { assetFromForm } from '#shared/lib/assets'
import { AssetRepository } from '../../../lib/erp/assets'

// Saves a fixed asset (the detail page saves automatically).
export default defineEventHandler(async (event) => {
  await requireUser(event)
  const erp = useErp(event)
  const id = idParam(event)
  const repository = new AssetRepository(erp.pool)
  if (await repository.get(id) === null) refuse('Dieses Anlagegut gibt es nicht mehr.')
  const input = assetFromForm(await readObject(event))
  if (typeof input === 'string') refuse(input)
  const problem = await repository.invoiceProblem(input, id)
  if (problem !== null) refuse(problem)
  await repository.update(id, input, erp.now())
  return { ok: true }
})
