import type { TaxOfficeBank } from '../../../../lib/erp/eric'

// The tax offices' accounts rarely change (only with a new ERiC version), so they are kept in memory.
const banks = new Map<string, TaxOfficeBank | null>()

// ELSTER settings and the transmissions of a year for the page "Umsatzsteuer": /api/erp/vat/elster?year=2026.
// Super only (not listed in server/lib/access.ts). The certificate itself is never sent to the browser.
export default defineEventHandler(async (event) => {
  await requireUser(event)
  const { erp, repo, service } = useElster(event)
  const settings = await repo.settings()
  const year = Number(getQuery(event).year ?? erp.today().slice(0, 4))
  if (!Number.isInteger(year) || year < 2000 || year > 2100) refuse('Ungültiges Jahr.')
  return {
    settings,
    bank: settings.taxOffice === null ? null : await officeBank(useEric(event), settings.taxOffice),
    missing: await service.missing(false),
    missingTest: await service.missing(true),
    transmissions: await repo.transmissions(year),
  }
})

/** The account to pay the tax to; null (and asked again next time) if ERiC fails or is missing. */
async function officeBank(eric: ReturnType<typeof useEric>, taxOffice: string): Promise<TaxOfficeBank | null> {
  if (banks.has(taxOffice)) return banks.get(taxOffice)!
  try {
    const bank = await eric.officeBank(taxOffice)
    banks.set(taxOffice, bank)
    return bank
  }
  catch {
    return null
  }
}
