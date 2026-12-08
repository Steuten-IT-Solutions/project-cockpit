// The payment terms (Zahlungsbedingungen) with the period from the settings, which applies
// when no term is the default.
export default defineEventHandler(async (event) => {
  await requireUser(event)
  const { master } = useErp(event)
  const [terms, settings] = await Promise.all([master.paymentTerms(), master.settings()])
  return { terms, settingsDays: settings?.paymentDays ?? 14 }
})
