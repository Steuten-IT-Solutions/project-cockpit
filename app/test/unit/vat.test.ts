import { describe, expect, it } from 'vitest'
import { baseCents, easterSunday, rateExpectedOn, rateNotDueYet, holidaysNrw, needsReview, parseRate, rateKey, suggestVatCase, vatDueDate, vatFields, vatMonths, vatPaymentStatus, epcQrText, vatTransferFields, vatTransferReference, type VatInvoice } from '../../shared/lib/vat'
import { readReceipt, vatPaymentFromInput } from '../../server/lib/erp/vat'
import { bmfRounding, fetchEcbMonthlyRates, parseEcbCsv } from '../../server/lib/erp/ecbRates'

const invoice = (over: Partial<VatInvoice> = {}): VatInvoice => ({
  id: 1, supplierName: 'Vercel Inc.', number: 'A-1', description: null, kind: 'invoice', issueDate: '2026-11-27', netCents: 1847, taxCents: 0,
  currency: 'EUR', originalNetCents: null, category: 'hosting', supplierCountry: 'US', vatCase: null, ...over,
})

describe('rateExpectedOn', () => {
  it('expects a month\'s official rate from the 5th of the next month on', () => {
    expect(rateExpectedOn('2026-12')).toBe('2027-01-05')
    expect(rateExpectedOn('2026-09')).toBe('2026-10-05')
    // December 2026: still running, then not out yet on 4 January, due on 5 January.
    expect(rateNotDueYet('2026-12', '2026-12-29')).toBe(true)
    expect(rateNotDueYet('2026-12', '2027-01-04')).toBe(true)
    expect(rateNotDueYet('2026-12', '2027-01-05')).toBe(false)
    expect(rateNotDueYet('2026-11', '2026-12-29')).toBe(false)
  })
})

describe('suggestVatCase', () => {
  it('sees no § 13b tax where VAT is on the invoice or the supplier is German', () => {
    expect(suggestVatCase({ taxCents: 1710, category: 'software' }, 'DE')).toMatchObject({ vatCase: 'none', sure: true })
    // Goods from abroad with German VAT (marketplace sellers) need no look.
    expect(suggestVatCase({ taxCents: 948, category: 'hardware' }, 'CN')).toMatchObject({ vatCase: 'none', sure: true })
    // A service from abroad with VAT may still be a § 13b case, so a person should look.
    expect(suggestVatCase({ taxCents: 380, category: 'hosting' }, 'US')).toMatchObject({ vatCase: 'none', sure: false })
    expect(suggestVatCase({ taxCents: 0, category: 'hosting' }, 'DE')).toMatchObject({ vatCase: 'none', sure: true })
  })
  it('proposes Kz 46/47 for the EU and 84/85 for other countries, to be checked', () => {
    expect(suggestVatCase({ taxCents: 0, category: 'software' }, 'IE')).toMatchObject({ vatCase: 'eu', sure: false })
    expect(suggestVatCase({ taxCents: 0, category: 'hosting' }, 'US')).toMatchObject({ vatCase: 'foreign', sure: false })
    // Switzerland and the United Kingdom are not in the EU.
    expect(suggestVatCase({ taxCents: 0, category: 'hosting' }, 'CH').vatCase).toBe('foreign')
    expect(suggestVatCase({ taxCents: 0, category: 'hosting' }, 'GB').vatCase).toBe('foreign')
  })
  it('leaves goods from abroad out (import VAT), but asks to check', () => {
    expect(suggestVatCase({ taxCents: 0, category: 'hardware' }, 'CN')).toMatchObject({ vatCase: 'none', sure: false })
  })
  it('proposes the case chosen before for the supplier, even with VAT on the invoice', () => {
    expect(suggestVatCase({ taxCents: 1710, category: 'software', rememberedCase: 'eu' }, 'IE')).toMatchObject({ vatCase: 'eu', sure: true })
    expect(suggestVatCase({ taxCents: 0, category: 'hosting', rememberedCase: 'none' }, 'US')).toMatchObject({ vatCase: 'none', sure: true })
    expect(suggestVatCase({ taxCents: 1710, category: 'software', rememberedCase: null }, 'IE')).toMatchObject({ vatCase: 'none', sure: false })
    // Different cases chosen for one supplier before (Anthropic from the US and from Ireland): only a guess.
    expect(suggestVatCase({ taxCents: 1710, category: 'software', rememberedCase: 'eu', rememberedMixed: true }, 'US')).toMatchObject({ vatCase: 'eu', sure: false })
  })
  it('asks to check when the supplier has no country', () => {
    expect(suggestVatCase({ taxCents: 0, category: 'hosting' }, null)).toMatchObject({ vatCase: 'none', sure: false })
    // Also with VAT on the invoice: the supplier may be abroad (Google Commerce Limited had no country).
    expect(suggestVatCase({ taxCents: 1710, category: 'software' }, null)).toMatchObject({ vatCase: 'none', sure: false })
    expect(suggestVatCase({ taxCents: 1710, category: 'software' }, '')).toMatchObject({ vatCase: 'none', sure: false })
  })
})

describe('baseCents', () => {
  it('takes euro invoices as they are and subtracts credit notes', () => {
    expect(baseCents(invoice(), new Map())).toBe(1847)
    expect(baseCents(invoice({ kind: 'credit', netCents: 11 }), new Map())).toBe(-11)
  })
  it('converts other currencies with the official rate of the invoice month', () => {
    const usd = invoice({ currency: 'USD', originalNetCents: 2000 })
    expect(baseCents(usd, new Map())).toBeNull()
    expect(baseCents(usd, new Map([[rateKey('USD', '2026-10'), 1.1]]))).toBeNull()
    // 20,00 USD at 1,1 USD per euro = 18,1818… € → 18,18 €.
    expect(baseCents(usd, new Map([[rateKey('USD', '2026-11'), 1.1]]))).toBe(1818)
  })
})

describe('vatFields', () => {
  it('cuts the bases to whole euros and computes the tax from the cents', () => {
    // 76,10 € → base 76 €, tax 19 % of 76,10 € = 14,459 → 14,46 €.
    expect(vatFields([{ vatCase: 'foreign', baseCents: 7610 }])).toEqual({ kz46: 0, kz47: 0, kz84: 76, kz85: 1446, kz83: 1446 })
    expect(vatFields([{ vatCase: 'eu', baseCents: 10000 }, { vatCase: 'foreign', baseCents: 999 }]))
      .toEqual({ kz46: 100, kz47: 1900, kz84: 9, kz85: 190, kz83: 2090 })
  })
  it('handles a month where credit notes outweigh invoices', () => {
    expect(vatFields([{ vatCase: 'foreign', baseCents: -250 }])).toEqual({ kz46: 0, kz47: 0, kz84: -2, kz85: -48, kz83: -48 })
  })
})

describe('vatMonths', () => {
  it('lists only months with § 13b tax and respects a case set by hand', () => {
    const months = vatMonths([
      invoice({ id: 1, issueDate: '2026-11-27' }),
      invoice({ id: 2, issueDate: '2026-10-27', netCents: 1814 }),
      invoice({ id: 3, issueDate: '2026-10-22', kind: 'credit', netCents: 11 }),
      invoice({ id: 4, issueDate: '2026-09-15', supplierName: 'Anthropic', taxCents: 1710, netCents: 9000 }),
      invoice({ id: 5, issueDate: '2026-08-27', vatCase: 'none' }),
    ], new Map())
    expect(months.map(m => m.period)).toEqual(['2026-10', '2026-11'])
    expect(months[0]!.lines.map(l => l.invoice.id)).toEqual([3, 2])
    expect(months[0]!.fields).toMatchObject({ kz84: 18, kz85: 343 })
    expect(months[1]!.dueDate).toBe('2026-12-10')
  })
  it('names the currencies whose rate is missing', () => {
    const [month] = vatMonths([invoice({ currency: 'USD', originalNetCents: 2000 })], new Map())
    expect(month!.missingRates).toEqual(['USD'])
  })
})

describe('needsReview', () => {
  it('asks for unsure suggestions until a case is set', () => {
    expect(needsReview(invoice())).toBe(true)
    expect(needsReview(invoice({ vatCase: 'foreign' }))).toBe(false)
    expect(needsReview(invoice({ taxCents: 100 }))).toBe(true)
    expect(needsReview(invoice({ taxCents: 100, supplierCountry: 'DE' }))).toBe(false)
  })
})

describe('deadlines', () => {
  it('knows Easter', () => {
    expect(easterSunday(2026)).toBe('2026-04-05')
    expect(easterSunday(2027)).toBe('2027-03-28')
    expect(easterSunday(2025)).toBe('2025-04-20')
  })
  it('knows the holidays of NRW', () => {
    const h = holidaysNrw(2026)
    expect(h.has('2026-04-03')).toBe(true) // Good Friday
    expect(h.has('2026-06-04')).toBe(true) // Corpus Christi
    expect(h.has('2026-11-01')).toBe(true)
  })
  it('moves the 10th past weekends and holidays', () => {
    expect(vatDueDate('2026-11')).toBe('2026-12-10') // Thursday
    expect(vatDueDate('2026-09')).toBe('2026-10-12') // 10 Oct 2026 is a Saturday
    expect(vatDueDate('2026-12')).toBe('2027-01-11') // 10 Jan 2027 is a Sunday
    expect(vatDueDate('2025-03')).toBe('2025-04-10')
  })
})

describe('parseRate', () => {
  it('reads German and English decimals', () => {
    expect(parseRate('1,0856')).toBe(1.0856)
    expect(parseRate(' 1.17 ')).toBe(1.17)
    expect(parseRate('0')).toBeNull()
    expect(parseRate('1,2345678')).toBeNull()
    expect(parseRate('abc')).toBeNull()
  })
})

describe('ECB rates', () => {
  it('reads the monthly averages and rounds like the BMF list', () => {
    // Shape of the ECB answer (format=csvdata), shortened to the columns that matter here.
    const csv = 'KEY,FREQ,CURRENCY,CURRENCY_DENOM,EXR_TYPE,EXR_SUFFIX,TIME_PERIOD,OBS_VALUE,OBS_STATUS\n'
      + 'EXR.M.USD.EUR.SP00.A,M,USD,EUR,SP00,A,2026-03,1.1558318181818181,A\n'
      + 'EXR.M.USD.EUR.SP00.A,M,USD,EUR,SP00,A,2025-10,1.1630434782608696,A\n'
    // BMF: März 2026 1,1558; Oktober 2025 1,1630.
    expect(parseEcbCsv(csv)).toEqual(new Map([['2026-03', 1.1558], ['2025-10', 1.163]]))
    expect(parseEcbCsv('nothing')).toEqual(new Map())
  })
  it('rounds yen to two decimals (BMF Januar 2025: 161,92)', () => {
    expect(bmfRounding(161.9213636363637)).toBe(161.92)
    expect(bmfRounding(0.9413954545455)).toBe(0.9414)
  })
  it('asks the ECB for the months and gives up quietly on errors', async () => {
    const urls: string[] = []
    const ok = (async (url: string) => {
      urls.push(url)
      return new Response('TIME_PERIOD,OBS_VALUE\n2026-11,1.1063523809523812\n')
    }) as unknown as typeof fetch
    expect(await fetchEcbMonthlyRates('USD', '2026-08', '2026-11', ok)).toEqual(new Map([['2026-11', 1.1064]]))
    expect(urls[0]).toBe('https://data-api.ecb.europa.eu/service/data/EXR/M.USD.EUR.SP00.A?startPeriod=2026-08&endPeriod=2026-11&format=csvdata')
    const failing = (async () => new Response('', { status: 500 })) as unknown as typeof fetch
    expect(await fetchEcbMonthlyRates('USD', '2026-08', '2026-11', failing)).toEqual(new Map())
    expect(await fetchEcbMonthlyRates('us$', '2026-08', '2026-11', ok)).toEqual(new Map())
  })
})

describe('VAT payments', () => {
  it('owes what was filed, before filing what is computed', () => {
    expect(vatPaymentStatus(344, null, [])).toEqual({ dueCents: 344, paidCents: 0, openCents: 344 })
    // Changed after filing: the tax office still books the filed 3,28 € until a correction is filed.
    expect(vatPaymentStatus(400, 328, [{ amountCents: 200 }, { amountCents: 128 }])).toEqual({ dueCents: 328, paidCents: 328, openCents: 0 })
    expect(vatPaymentStatus(328, 328, [{ amountCents: 500 }]).openCents).toBe(-172)
  })

  it('checks a typed payment', () => {
    const ok = { period: '2026-08', paidOn: '2026-12-18', amount: '3,28', paidFrom: 'business' }
    expect(vatPaymentFromInput(ok, '2026-12-18')).toEqual({ period: '2026-08', paidOn: '2026-12-18', amountCents: 328, paidFrom: 'business', note: null })
    expect(vatPaymentFromInput({ ...ok, note: '  USt 08/26 ' }, '2026-12-18')).toMatchObject({ note: 'USt 08/26' })
    expect(vatPaymentFromInput({ ...ok, period: '2026-13' }, '2026-12-18')).toBe('Ungültiger Monat.')
    expect(vatPaymentFromInput({ ...ok, paidOn: '2026-12-19' }, '2026-12-18')).toContain('nicht in der Zukunft')
    expect(vatPaymentFromInput({ ...ok, amount: '0' }, '2026-12-18')).toContain('Betrag')
    expect(vatPaymentFromInput({ ...ok, amount: 'drei' }, '2026-12-18')).toContain('Betrag')
    expect(vatPaymentFromInput({ ...ok, paidFrom: 'cash' }, '2026-12-18')).toContain('Konto')
  })
})

describe('VAT transfer details', () => {
  it('writes the details to paste into the banking app', () => {
    const reference = vatTransferReference(' 123/4567/8901 ', '2026-08')
    expect(reference).toBe('123/4567/8901 Umsatzsteuer 08/2026')
    const fields = vatTransferFields({ holder: 'Finanzamt Neuss', iban: 'DE14300000000030001509', bic: 'MARKDEF1300' }, 328, reference)
    expect(fields.map(f => [f.label, f.shown, f.copied])).toEqual([
      ['Empfänger', 'Finanzamt Neuss', 'Finanzamt Neuss'],
      ['IBAN', 'DE14 3000 0000 0030 0015 09', 'DE14300000000030001509'],
      ['BIC', 'MARKDEF1300', 'MARKDEF1300'],
      ['Betrag', '3,28 €', '3,28'],
      ['Verwendungszweck', '123/4567/8901 Umsatzsteuer 08/2026', '123/4567/8901 Umsatzsteuer 08/2026'],
    ])
    expect(vatTransferFields({ holder: 'Finanzamt X', iban: 'DE14300000000030001509', bic: null }, 1234, 'r').map(f => f.label)).not.toContain('BIC')
  })

  it('writes a GiroCode (EPC QR code version 002)', () => {
    expect(epcQrText({ holder: 'Finanzamt Neuss', iban: 'DE14300000000030001509', bic: 'MARKDEF1300' }, 328, '123/4567/8901 Umsatzsteuer 08/2026').split('\n')).toEqual([
      'BCD', '002', '1', 'SCT', 'MARKDEF1300', 'Finanzamt Neuss', 'DE14300000000030001509', 'EUR3.28', '', '', '123/4567/8901 Umsatzsteuer 08/2026',
    ])
  })
})

describe('transfer confirmations', () => {
  // Shaped like the text of a banking app's confirmation (pdftotext or OCR of a screenshot).
  const text = 'Überweisung gesendet\n18. Dez. 2026, 21:40\n-3,28 €\nAn Finanzamt Neuss\nIBAN DE14 3000 0000 0030 0015 09\n'
    + 'Referenz 123/4567/8901 Umsatzsteuer 08/2026\nGebühr 0,00 €\n'

  it('reads the open amount and the day of the transfer', () => {
    expect(readReceipt(text, 328, '2026-08', '2026-12-18')).toEqual({ amountCents: 328, paidOn: '2026-12-18', otherPeriod: null })
    // Another amount than the open one counts only if it is the only one (here 0,00 is ignored).
    expect(readReceipt(text, 413, '2026-08', '2026-12-18')).toMatchObject({ amountCents: 328, paidOn: '2026-12-18' })
    // The reference names August: uploaded for September it is refused.
    expect(readReceipt(text, 413, '2026-09', '2026-12-18').otherPeriod).toBe('2026-08')
    expect(readReceipt(`${text}Kontostand 1.234,56 €`, 413, '2026-08', '2026-12-18').amountCents).toBeNull()
  })

  it('reads a Revolut confirmation (pdftotext -layout, numbers changed)', () => {
    const revolut = [
      '                         Überweisungsbestätigung',
      '                                                Generiert am 18.12.2026',
      'MAX MUSTERMANN',
      'IBAN      DE00 0000 0000 0000 0000 00          Wertstellungsdatum          2026-12-18',
      'BIC      REVODEB2XXX                           Veranlassungsdatum          2026-12-18',
      'Überweisungsdaten',
      '   Betrag                                     €3.28',
      '   Gebühr                                     €0',
      '   Verwendungszweck                123/4567/8901 Umsatzsteuer 08/2026',
      '   Transaktionsreferenz            REVITR00000000000000000',
      'Empfängerdaten',
      '   Name                            Finanzamt Neuss',
      '   Kontonummer                     DE14 3000 0000 0030 0015 09',
      '            +370 5 214 3608     ... Handelsregisternummer HRB 249024 B ...',
    ].join('\n')
    expect(readReceipt(revolut, 328, '2026-08', '2026-12-18')).toEqual({ amountCents: 328, paidOn: '2026-12-18', otherPeriod: null })
  })

  it('takes only a day between the month and today', () => {
    expect(readReceipt('Rechnung vom 27.08.2026\nGesendet 17.12.2026\n3,28 €', 328, '2026-08', '2026-12-18').paidOn).toBe('2026-12-17')
    expect(readReceipt('Rechnung vom 27.08.2026\nGesendet 19.12.2026\n3,28 €', 328, '2026-08', '2026-12-18').paidOn).toBe('2026-08-27')
    expect(readReceipt('Gesendet 19.12.2026\n3,28 €', 328, '2026-08', '2026-12-18').paidOn).toBeNull()
    expect(readReceipt('3,28 €', 328, '2026-08', '2026-12-18').paidOn).toBeNull()
  })
})
