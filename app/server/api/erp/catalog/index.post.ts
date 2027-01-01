import { catalogFromBody } from '../../../lib/erp/forms'

export default defineEventHandler(async (event) => {
  await requireUser(event)
  const erp = useErp(event)
  const body = await readObject(event)
  const item = catalogFromBody(body, (await erp.master.settings())?.smallBusiness ?? true)
  if (typeof item === 'string') refuse(item)
  const id = await erp.master.addCatalogItem(item, erp.now())
  if (body.isDefault === true) await erp.master.setDefaultArticle(id, true)
  return { id, message: `${item.name} angelegt.` }
})
