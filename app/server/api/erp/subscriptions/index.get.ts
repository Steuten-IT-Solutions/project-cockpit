import { SubscriptionRepository } from '../../../lib/erp/subscriptions'
import { VARIABLE, VariableRepository } from '../../../lib/github/maintenanceVariable'

export default defineEventHandler(async (event) => {
  await requireUser(event)
  const erp = useErp(event)
  // KOMPANIE_WARTUNG as last written or checked, so the page can show it and any error.
  const variable = await new VariableRepository(erp.pool).get(VARIABLE)
  return {
    subscriptions: await new SubscriptionRepository(erp.pool).list(), ...await editorData(event), today: erp.today(),
    variable, variableSync: erp.config.github !== null && erp.config.releases !== null,
  }
})
