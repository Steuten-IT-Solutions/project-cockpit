import { categoryFromBody } from '../../../lib/erp/forms'

export default defineEventHandler(async (event) => {
  await requireUser(event)
  const erp = useErp(event)
  const category = categoryFromBody(await readObject(event))
  if (typeof category === 'string') refuse(category)
  const id = await erp.master.saveCategory(null, category.name, erp.now())
  return { id, message: `${category.name} angelegt.` }
})
