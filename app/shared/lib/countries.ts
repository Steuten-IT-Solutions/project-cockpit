// The countries for the address forms (customers, suppliers): the officially assigned ISO 3166-1
// alpha-2 codes, which the database stores (CHAR(2)) and e-invoices need. The German names come
// from the browser's or Node's own country names (Intl.DisplayNames), so no list of names has to
// be maintained here.

export const COUNTRY_CODES = [
  'AD', 'AE', 'AF', 'AG', 'AI', 'AL', 'AM', 'AO', 'AQ', 'AR', 'AS', 'AT', 'AU', 'AW', 'AX', 'AZ', 'BA', 'BB', 'BD', 'BE', 'BF', 'BG', 'BH', 'BI', 'BJ',
  'BL', 'BM', 'BN', 'BO', 'BQ', 'BR', 'BS', 'BT', 'BV', 'BW', 'BY', 'BZ', 'CA', 'CC', 'CD', 'CF', 'CG', 'CH', 'CI', 'CK', 'CL', 'CM', 'CN', 'CO', 'CR',
  'CU', 'CV', 'CW', 'CX', 'CY', 'CZ', 'DE', 'DJ', 'DK', 'DM', 'DO', 'DZ', 'EC', 'EE', 'EG', 'EH', 'ER', 'ES', 'ET', 'FI', 'FJ', 'FK', 'FM', 'FO', 'FR',
  'GA', 'GB', 'GD', 'GE', 'GF', 'GG', 'GH', 'GI', 'GL', 'GM', 'GN', 'GP', 'GQ', 'GR', 'GS', 'GT', 'GU', 'GW', 'GY', 'HK', 'HM', 'HN', 'HR', 'HT', 'HU',
  'ID', 'IE', 'IL', 'IM', 'IN', 'IO', 'IQ', 'IR', 'IS', 'IT', 'JE', 'JM', 'JO', 'JP', 'KE', 'KG', 'KH', 'KI', 'KM', 'KN', 'KP', 'KR', 'KW', 'KY', 'KZ',
  'LA', 'LB', 'LC', 'LI', 'LK', 'LR', 'LS', 'LT', 'LU', 'LV', 'LY', 'MA', 'MC', 'MD', 'ME', 'MF', 'MG', 'MH', 'MK', 'ML', 'MM', 'MN', 'MO', 'MP', 'MQ',
  'MR', 'MS', 'MT', 'MU', 'MV', 'MW', 'MX', 'MY', 'MZ', 'NA', 'NC', 'NE', 'NF', 'NG', 'NI', 'NL', 'NO', 'NP', 'NR', 'NU', 'NZ', 'OM', 'PA', 'PE', 'PF',
  'PG', 'PH', 'PK', 'PL', 'PM', 'PN', 'PR', 'PS', 'PT', 'PW', 'PY', 'QA', 'RE', 'RO', 'RS', 'RU', 'RW', 'SA', 'SB', 'SC', 'SD', 'SE', 'SG', 'SH', 'SI',
  'SJ', 'SK', 'SL', 'SM', 'SN', 'SO', 'SR', 'SS', 'ST', 'SV', 'SX', 'SY', 'SZ', 'TC', 'TD', 'TF', 'TG', 'TH', 'TJ', 'TK', 'TL', 'TM', 'TN', 'TO', 'TR',
  'TT', 'TV', 'TW', 'TZ', 'UA', 'UG', 'UM', 'US', 'UY', 'UZ', 'VA', 'VC', 'VE', 'VG', 'VI', 'VN', 'VU', 'WF', 'WS', 'YE', 'YT', 'ZA', 'ZM', 'ZW',
] as const

/** Shown first: Germany and its neighbours, where most customers and suppliers are. */
const FIRST = ['DE', 'AT', 'CH', 'NL', 'BE', 'LU', 'FR', 'DK', 'PL', 'CZ']

/** The name of a country code, e.g. "GB" → "Vereinigtes Königreich" (German by default); the code itself if unknown. */
export function countryName(code: string, language = 'de'): string {
  try {
    return new Intl.DisplayNames([language], { type: 'region' }).of(code) ?? code
  }
  catch {
    return code
  }
}

/**
 * The choices of a country select: the frequent ones first, then all others by German name. A
 * stored code that is not in the list (e.g. read from an e-invoice) stays selectable.
 */
export function countryItems(current: string | null = null): { value: string, label: string }[] {
  const item = (code: string) => ({ value: code, label: countryName(code) })
  const rest = COUNTRY_CODES.filter(c => !FIRST.includes(c)).map(item).sort((a, b) => a.label.localeCompare(b.label, 'de'))
  const known = new Set<string>(COUNTRY_CODES)
  const extra = current !== null && current !== '' && !known.has(current) ? [{ value: current, label: countryName(current) }] : []
  return [...FIRST.map(item), ...rest, ...extra]
}

/**
 * The country line below a printed address, or null: only a buyer in another country than the
 * seller gets one, in capitals as the postal services ask for (e.g. "ÖSTERREICH", "UNITED KINGDOM"
 * on an English document). Node computes it because the server's PHP has no intl extension.
 */
export function addressCountryLine(country: string, sellerCountry: string, language: string): string | null {
  if (country === '' || country === sellerCountry) return null
  return countryName(country, language).toLocaleUpperCase(language)
}
