import { describe, expect, it } from 'vitest'
import { Eric, ERIC_HINTS, readCheck, serverErrors, transferTicket, type EricAnswer, type EricRun, readOfficeBank } from '../../server/lib/erp/eric'

// The answers below are shaped like those of ERiC 45 (schema EricBearbeiteVorgang.xsd and the
// ELSTER header schema), recorded with the checks of the UStVA 2026 example.

const answer = (over: Partial<EricAnswer> = {}): EricAnswer => ({ rc: 0, text: '', result: '', server: '', pdf: null, ...over })

const hint = `<EricBearbeiteVorgang xmlns="http://www.elster.de/EricXML/1.2/EricBearbeiteVorgang">
  <Hinweis><Nutzdatenticket>1</Nutzdatenticket><RegelName>WIdNr_Hinweis</RegelName><Text>Bitte geben Sie Ihre Wirtschafts-Identifikationsnummer (W-IdNr.) an.</Text></Hinweis>
</EricBearbeiteVorgang>`

const error = `<EricBearbeiteVorgang xmlns="http://www.elster.de/EricXML/1.2/EricBearbeiteVorgang">
  <FehlerRegelpruefung><Nutzdatenticket>1</Nutzdatenticket><Text>Die Felder &apos;Kz84&apos; und &apos;Kz85&apos; sind gemeinsam einzugeben.</Text></FehlerRegelpruefung>
</EricBearbeiteVorgang>`

const server = `<Elster xmlns="http://www.elster.de/elsterxml/schema/v11"><TransferHeader version="11"><TransferTicket>et1abc</TransferTicket>
  <RC><Rueckgabe><Code>0</Code><Text>Daten wurden erfolgreich angenommen.</Text></Rueckgabe></RC></TransferHeader>
  <DatenTeil><Nutzdatenblock><NutzdatenHeader version="11"><RC><Rueckgabe><Code>0</Code><Text>Verarbeitung fehlerfrei.</Text></Rueckgabe></RC></NutzdatenHeader></Nutzdatenblock></DatenTeil></Elster>`

describe('reading ERiC answers', () => {
  it('accepts success and hints, refuses rule errors', () => {
    expect(readCheck(answer())).toEqual({ ok: true, errors: [], hints: [] })
    expect(readCheck(answer({ rc: ERIC_HINTS, result: hint }))).toEqual({ ok: true, errors: [], hints: ['Bitte geben Sie Ihre Wirtschafts-Identifikationsnummer (W-IdNr.) an.'] })
    expect(readCheck(answer({ rc: 610001002, result: error }))).toEqual({ ok: false, errors: ['Die Felder \'Kz84\' und \'Kz85\' sind gemeinsam einzugeben.'], hints: [] })
    expect(readCheck(answer({ rc: 610301202, text: 'Die im XML angegebene Hersteller-ID ist gesperrt.' })).errors).toEqual(['Die im XML angegebene Hersteller-ID ist gesperrt.'])
  })

  it('finds the transfer ticket and server errors', () => {
    expect(transferTicket(server)).toBe('et1abc')
    expect(serverErrors(server)).toEqual([])
    expect(serverErrors(server.replace('<Code>0</Code><Text>Verarbeitung', '<Code>610101292</Code><Text>Fehler'))).toEqual(['Fehler fehlerfrei. (610101292)'])
  })
})

describe('Eric', () => {
  it('passes the PIN and certificate only to the helper and reports a successful send', async () => {
    const seen: Record<string, unknown>[] = []
    const run: EricRun = async (request) => {
      seen.push(request)
      return answer({ server, pdf: 'JVBERi0=' })
    }
    const sent = await new Eric(run).send('<Elster/>', 'UStVA_2026', Buffer.from('pfx'), '123456')
    expect(sent).toMatchObject({ ok: true, ticket: 'et1abc', pdf: 'JVBERi0=', errors: [] })
    expect(seen[0]).toEqual({ action: 'send', xml: '<Elster/>', dataType: 'UStVA_2026', print: true, certificate: 'cGZ4', pin: '123456' })
  })

  it('does not count a send without ticket as success', async () => {
    const sent = await new Eric(async () => answer({ rc: 610201106, text: 'eSigner: falsche PIN' })).send('<Elster/>', 'UStVA_2026', Buffer.from('pfx'), '0')
    expect(sent).toMatchObject({ ok: false, ticket: null, errors: ['eSigner: falsche PIN'] })
  })

  it('converts tax numbers and returns null when ERiC finds them invalid', async () => {
    const eric = new Eric(async r => (r.taxNumber === '133/8150/8159' ? answer({ result: '5133081508159' }) : answer({ rc: 610001034, text: 'Ungültige Steuernummer.' })))
    expect(await eric.elsterTaxNumber('133/8150/8159', '5133')).toBe('5133081508159')
    expect(await eric.elsterTaxNumber('133/8150/8158', '5133')).toBeNull()
  })
})

describe('tax office bank', () => {
  it('reads the first account of ERiC\'s tax office data', () => {
    // Shortened answer of EricHoleFinanzamtsdaten for 5122 (Neuss).
    const xml = '<EricHoleFinanzamtsdaten><Finanzamtsdaten><BuFaNr>5122</BuFaNr><Name>Neuss</Name><BankverbindungListe><Bankverbindung>'
      + '<IBAN>DE14300000000030001509</IBAN><BIC>MARKDEF1300</BIC><Finanzinstitut>DEUTSCHE BUNDESBANK</Finanzinstitut><Kontoinhaber>Finanzamt Neuss</Kontoinhaber>'
      + '</Bankverbindung></BankverbindungListe></Finanzamtsdaten></EricHoleFinanzamtsdaten>'
    expect(readOfficeBank(xml)).toEqual({ holder: 'Finanzamt Neuss', iban: 'DE14300000000030001509', bic: 'MARKDEF1300', bankName: 'DEUTSCHE BUNDESBANK' })
    expect(readOfficeBank(xml.replace('<Kontoinhaber>Finanzamt Neuss</Kontoinhaber>', ''))?.holder).toBe('Finanzamt Neuss')
    expect(readOfficeBank('<Finanzamtsdaten><Name>Testfinanzamt</Name></Finanzamtsdaten>')).toBeNull()
  })
})
