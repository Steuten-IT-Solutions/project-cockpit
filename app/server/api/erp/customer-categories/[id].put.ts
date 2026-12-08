import { categoryFromBody } from '../../../lib/erp/forms'

export default defineEventHandler(async (event) => {
  await requireUser(event)
  const erp = useErp(event)
  const id = idParam(event)
  if (await erp.master.category(id) === null) refuse('Diese Kundenkategorie gibt es nicht mehr.')
  const category = categoryFromBody(await readObject(event))
  if (typeof category === 'string') refuse(category)
  await erp.master.saveCategory(id, category.name, erp.now())
  return { message: `${category.name} gespeichert.` }
})
