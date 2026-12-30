import { businessFromInput } from '#shared/lib/annual'

// Saves "Art des Betriebs" and the first day of the business, which both yearly returns ask for.
export default defineEventHandler(async (event) => {
  await requireUser(event)
  const { erp, repo } = useAnnual(event)
  const input = businessFromInput(await readObject(event), erp.today())
  if (typeof input === 'string') refuse(input)
  await repo.saveBusiness(input, erp.now())
  return { message: 'Gespeichert.' }
})
