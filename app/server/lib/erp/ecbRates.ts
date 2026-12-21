// The official monthly exchange rates for VAT (§ 16 Abs. 6 UStG). The Federal Ministry of Finance
// publishes them monthly, but its pages cannot be read by a program (they sit behind a captcha).
// Its values are the monthly averages of the ECB's euro reference rates, rounded as the ministry
// prints them; this was checked against the BMF lists for January to October 2025 and March 2026
// (USD, CHF, JPY all equal). The ECB offers those averages through its public data API, so the
// ERP fetches them there. A rate can still be typed in by hand on the page, which wins.

const ECB_API = 'https://data-api.ecb.europa.eu/service/data/EXR'

/**
 * Rounds like the BMF list: four decimals, two for currencies worth less than a hundredth of a
 * euro per unit (e.g. 161,92 yen).
 */
export function bmfRounding(rate: number): number {
  const decimals = rate >= 100 ? 2 : 4
  return Number(rate.toFixed(decimals))
}

/**
 * Reads the ECB's CSV answer (format=csvdata) for the monthly series EXR.M.<currency>.EUR.SP00.A:
 * one row per month with TIME_PERIOD ("2026-11") and OBS_VALUE. Returns month → rounded rate.
 */
export function parseEcbCsv(csv: string): Map<string, number> {
  const lines = csv.trim().split(/\r?\n/)
  const header = (lines.shift() ?? '').split(',')
  const periodAt = header.indexOf('TIME_PERIOD')
  const valueAt = header.indexOf('OBS_VALUE')
  const result = new Map<string, number>()
  if (periodAt < 0 || valueAt < 0) return result
  for (const line of lines) {
    // The series' columns hold no commas inside values (codes, numbers), so a plain split is enough.
    const cells = line.split(',')
    const period = cells[periodAt] ?? ''
    const value = Number(cells[valueAt])
    if (/^\d{4}-\d{2}$/.test(period) && Number.isFinite(value) && value > 0) result.set(period, bmfRounding(value))
  }
  return result
}

/** Fetches the monthly rates of one currency for the months from…to ("2026-08"); empty on any failure. */
export async function fetchEcbMonthlyRates(currency: string, from: string, to: string, fetchImpl: typeof fetch = fetch): Promise<Map<string, number>> {
  if (!/^[A-Z]{3}$/.test(currency)) return new Map()
  const url = `${ECB_API}/M.${currency}.EUR.SP00.A?startPeriod=${from}&endPeriod=${to}&format=csvdata`
  try {
    const response = await fetchImpl(url, { headers: { Accept: 'text/csv' }, redirect: 'manual', signal: AbortSignal.timeout(5_000) })
    if (!response.ok) return new Map()
    return parseEcbCsv(await response.text())
  }
  catch (e) {
    console.error('[cockpit erp] ECB rates:', e)
    return new Map()
  }
}
