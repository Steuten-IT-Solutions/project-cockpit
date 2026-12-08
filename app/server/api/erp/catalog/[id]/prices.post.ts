import { priceFromBody } from '../../../../lib/erp/forms'

// A new entry in the article's price list.
export default defineEventHandler(async (event) => {
  await requireUser(event)
  const erp = useErp(event)
  const id = idParam(event)
  if (await erp.master.catalogItem(id) === null) refuse('Den Artikel gibt es nicht mehr.')
  const price = priceFromBody(await readObject(event), (await erp.master.customers()).map(c => c.id), (await erp.master.categories()).map(c => c.id))
  if (typeof price === 'string') refuse(price)
  const priceId = await erp.master.addPrice(id, price, erp.now())
  return { id: priceId, message: 'Preis gespeichert.' }
})
