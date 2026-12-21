import { spawn } from 'node:child_process'
import { join } from 'node:path'

// The bridge to ERiC, the library of the tax administration that checks, encrypts and sends
// ELSTER data. ERiC is a native C library; Node cannot load it without a compiled add-on, and a
// crash in it would take the whole cockpit down. So each request starts the small Python script
// bin/eric-helper.py (Python can call C libraries with its built-in ctypes), passes one JSON
// object on standard input and reads one JSON object back. The certificate PIN only travels
// through that pipe and is never stored.
//
// ERiC is not part of the repository (its licence forbids passing it on); "cockpit-setup eric"
// installs it on the server. Without it every call answers with ERIC_MISSING.

export const ERIC_MISSING = 'ERiC ist auf dem Server nicht eingerichtet (cockpit-setup eric).'
const TIMEOUT_MS = 120_000
/** The helper's answer when ERiC's library is not found (not an ERiC code). */
const ERIC_NOT_INSTALLED = -2

export class EricError extends Error {}

export interface EricAnswer { rc: number, text: string, result: unknown, server: string, pdf: string | null }

export type EricRun = (request: Record<string, unknown>) => Promise<EricAnswer>

/** Starts "python3 -I bin/eric-helper.py" in the app folder (the same folder as bin/invoice.php). */
export function ericRunner(appDir: string, python = 'python3'): EricRun {
  return request => new Promise((resolve, reject) => {
    const child = spawn(python, ['-I', join(appDir, 'bin/eric-helper.py')], { stdio: ['pipe', 'pipe', 'pipe'], timeout: TIMEOUT_MS })
    let out = ''
    let err = ''
    child.stdout.setEncoding('utf8').on('data', (d: string) => { out += d })
    child.stderr.setEncoding('utf8').on('data', (d: string) => { err += d })
    child.on('error', reject)
    child.on('close', (code) => {
      try {
        const answer = JSON.parse(out) as EricAnswer
        if (answer.rc === ERIC_NOT_INSTALLED) reject(new EricError(ERIC_MISSING))
        else resolve(answer)
      }
      catch {
        // A missing library ends in a Python traceback with OSError from ctypes.
        if (/OSError|No such file/u.test(err)) reject(new EricError(ERIC_MISSING))
        else reject(new Error(`bin/eric-helper.py failed (exit ${code ?? 'killed'}): ${err.slice(-500)}`))
      }
    })
    child.stdin.end(JSON.stringify(request))
  })
}


/** ERiC's code for "valid, but with hints": the data can be sent. */
export const ERIC_HINTS = 610001003

export interface EricCheck {
  ok: boolean
  /** Errors of the plausibility check: the data cannot be sent like this. */
  errors: string[]
  /** Hints: worth reading, but the data can be sent. */
  hints: string[]
}

const decode = (s: string) => s.replace(/&lt;/gu, '<').replace(/&gt;/gu, '>').replace(/&quot;/gu, '"').replace(/&apos;/gu, '\'').replace(/&amp;/gu, '&')

/** The <Text> of every <tag> block in an ERiC answer. */
function texts(xml: string, tag: string): string[] {
  const blocks = xml.match(new RegExp(`<${tag}>[\\s\\S]*?</${tag}>`, 'gu')) ?? []
  return blocks.map(b => decode(/<Text>([\s\S]*?)<\/Text>/u.exec(b)?.[1]?.trim() ?? '')).filter(t => t !== '')
}

/** Reads the answer of EricBearbeiteVorgang (schema EricBearbeiteVorgang.xsd). */
export function readCheck(answer: EricAnswer): EricCheck {
  const result = typeof answer.result === 'string' ? answer.result : ''
  const errors = texts(result, 'FehlerRegelpruefung')
  const hints = texts(result, 'Hinweis')
  const ok = answer.rc === 0 || answer.rc === ERIC_HINTS
  if (!ok && errors.length === 0) errors.push(answer.text || `ERiC-Fehler ${answer.rc}`)
  return { ok, errors, hints }
}

/** The transfer ticket the ELSTER server assigned (TransferHeader/TransferTicket of its answer). */
export function transferTicket(serverXml: string): string | null {
  return /<TransferTicket>([^<]+)<\/TransferTicket>/u.exec(serverXml)?.[1]?.trim() ?? null
}

/**
 * The messages of the server answer that are not "OK": return codes other than 0 in the transfer
 * or the data header (Elster/TransferHeader/RC and NutzdatenHeader/RC).
 */
export function serverErrors(serverXml: string): string[] {
  const blocks = serverXml.match(/<Rueckgabe>[\s\S]*?<\/Rueckgabe>/gu) ?? []
  return blocks
    .map(b => ({ code: /<Code>([^<]*)<\/Code>/u.exec(b)?.[1]?.trim() ?? '', text: decode(/<Text>([\s\S]*?)<\/Text>/u.exec(b)?.[1]?.trim() ?? '') }))
    .filter(r => r.code !== '' && r.code !== '0')
    .map(r => `${r.text} (${r.code})`)
}

export interface TaxOffice { id: string, name: string, state: string }

/** The account of a tax office for tax payments, as ERiC lists it (EricHoleFinanzamtsdaten). */
export interface TaxOfficeBank { holder: string, iban: string, bic: string | null, bankName: string | null }

/** The first bank account in ERiC's tax office data; null if there is none (test offices). */
export function readOfficeBank(xml: string): TaxOfficeBank | null {
  const block = /<Bankverbindung>([\s\S]*?)<\/Bankverbindung>/u.exec(xml)?.[1]
  if (block === undefined) return null
  const field = (name: string) => {
    const value = new RegExp(`<${name}>([^<]+)</${name}>`, 'u').exec(block)?.[1]?.trim()
    return value === undefined ? null : decode(value)
  }
  const iban = field('IBAN')?.replace(/\s/gu, '') ?? null
  if (iban === null) return null
  const office = /<Name>([^<]+)<\/Name>/u.exec(xml)?.[1]?.trim()
  return { holder: field('Kontoinhaber') ?? (office ? `Finanzamt ${decode(office)}` : 'Finanzamt'), iban, bic: field('BIC'), bankName: field('Finanzinstitut') }
}

/** Thin typed calls on top of a runner, so routes do not deal with the JSON protocol. */
export class Eric {
  constructor(private readonly run: EricRun) {}

  async offices(): Promise<TaxOffice[]> {
    const answer = await this.run({ action: 'offices' })
    if (answer.rc !== 0) throw new EricError(answer.text)
    return answer.result as TaxOffice[]
  }

  /** The account to pay the tax to; null if ERiC has none for this office. */
  async officeBank(taxOffice: string): Promise<TaxOfficeBank | null> {
    const answer = await this.run({ action: 'office', taxOffice })
    return answer.rc === 0 && typeof answer.result === 'string' ? readOfficeBank(answer.result) : null
  }

  /** The tax number from the tax office's letters in the 13-digit ELSTER format; null if ERiC finds it invalid. */
  async elsterTaxNumber(taxNumber: string, taxOffice: string): Promise<string | null> {
    const answer = await this.run({ action: 'taxnumber', taxNumber, taxOffice })
    return answer.rc === 0 && typeof answer.result === 'string' ? answer.result : null
  }

  /** Checks the data like the tax office would and makes a preview PDF of the return. */
  async validate(xml: string, dataType: string): Promise<EricCheck & { pdf: string | null }> {
    const answer = await this.run({ action: 'validate', xml, dataType, print: true })
    return { ...readCheck(answer), pdf: answer.pdf }
  }

  /** Sends the data, signed with the certificate. Returns the transfer ticket and the protocol PDF. */
  async send(xml: string, dataType: string, certificate: Buffer, pin: string) {
    const answer = await this.run({ action: 'send', xml, dataType, print: true, certificate: certificate.toString('base64'), pin })
    const check = readCheck(answer)
    const errors = [...check.errors, ...serverErrors(answer.server)]
    const ticket = transferTicket(answer.server)
    return { ok: check.ok && errors.length === 0 && ticket !== null, errors: [...new Set(errors)], hints: check.hints, ticket, pdf: answer.pdf, server: answer.server }
  }
}
