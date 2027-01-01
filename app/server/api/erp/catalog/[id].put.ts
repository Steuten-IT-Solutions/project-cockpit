import { catalogFromBody } from '../../../lib/erp/forms'

export default defineEventHandler(async (event) => {
  await requireUser(event)
  const erp = useErp(event)
  const id = idParam(event)
  if (await erp.master.catalogItem(id) === null) refuse('Der Eintrag existiert nicht mehr.')
  const body = await readObject(event)
  const item = catalogFromBody(body, (await erp.master.settings())?.smallBusiness ?? true)
  if (typeof item === 'string') refuse(item)
  await erp.master.updateCatalogItem(id, item)
  if (typeof body.isDefault === 'boolean') await erp.master.setDefaultArticle(id, body.isDefault)
  return { message: `${item.name} gespeichert.` }
})
