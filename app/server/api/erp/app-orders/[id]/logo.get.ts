import { APP_LOGO_TYPES } from '#shared/lib/appOrders'
import { AppOrderRepository } from '../../../../lib/erp/appOrders'

/**
 * The logo a club sent. Always as a download: it comes from a stranger, and an SVG opened as a
 * page of its own could run scripts here. In an <img> it cannot, and the header does not matter.
 */
export default defineEventHandler(async (event) => {
  await requireUser(event)
  const id = idParam(event)
  const logo = await new AppOrderRepository(useErp(event).pool).logo(id)
  if (logo === null) throw createError({ statusCode: 404, statusMessage: 'Kein Logo vorhanden.' })
  return sendFile(event, logo.data, `logo-${id}.${APP_LOGO_TYPES[logo.type] ?? 'bin'}`, logo.type)
})
