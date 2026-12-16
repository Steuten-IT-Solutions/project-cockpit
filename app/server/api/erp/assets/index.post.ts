import { assetFromForm } from '#shared/lib/assets'
import { AssetRepository } from '../../../lib/erp/assets'

// Adds a fixed asset, from an incoming invoice or brought in from private property.
export default defineEventHandler(async (event) => {
  await requireUser(event)
  const erp = useErp(event)
  const input = assetFromForm(await readObject(event))
  if (typeof input === 'string') refuse(input)
  const repository = new AssetRepository(erp.pool)
  const problem = await repository.invoiceProblem(input, null)
  if (problem !== null) refuse(problem)
  const id = await repository.create(input, erp.now())
  return { id, message: `${input.name} ins Anlagenverzeichnis aufgenommen.` }
})
