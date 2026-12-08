import { priceFromBody } from '../../../../../lib/erp/forms'

export default defineEventHandler(async (event) => {
  await requireUser(event)
  const erp = useErp(event)
  const price = priceFromBody(await readObject(event), (await erp.master.customers()).map(c => c.id), (await erp.master.categories()).map(c => c.id))
  if (typeof price === 'string') refuse(price)
  if (!await erp.master.updatePrice(idParam(event), idParam(event, 'priceId'), price)) refuse('Diesen Preis gibt es nicht mehr.')
  return { message: 'Preis gespeichert.' }
})
