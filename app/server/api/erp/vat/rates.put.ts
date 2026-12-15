import { parseRate } from '#shared/lib/vat'
import { VatRepository } from '../../../lib/erp/vat'

// Stores the official monthly rate of the Federal Ministry of Finance (§ 16 Abs. 6 UStG) for one
// currency and month, typed in by hand; an empty rate removes it, and the page fetches the ECB's again.
export default defineEventHandler(async (event) => {
  await requireUser(event)
  const erp = useErp(event)
  const body = await readObject(event)
  const currency = typeof body.currency === 'string' ? body.currency : ''
  const period = typeof body.period === 'string' ? body.period : ''
  const text = typeof body.rate === 'string' ? body.rate : ''
  if (!/^[A-Z]{3}$/.test(currency) || currency === 'EUR') refuse('Ungültige Währung.')
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(period)) refuse('Ungültiger Monat.')
  const rate = text.trim() === '' ? null : parseRate(text)
  if (text.trim() !== '' && rate === null) refuse('Bitte den Kurs als Zahl eintragen, z. B. 1,0856 (Dollar je Euro).')
  await new VatRepository(erp.pool).saveRate(currency, period, rate, 'manual', erp.now())
  return { ok: true }
})
