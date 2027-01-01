import type { Pool } from 'mysql2/promise'
import { cleanText, isEmail } from '#shared/lib/erp'
import { localTime } from '#shared/lib/format'
import type { CompanySettings, ContractWithdrawal } from '#shared/types/erp'
import { exec, rows } from './sql'

// The online withdrawal function (§ 356a BGB, page /widerruf). Whoever offers consumers contracts
// on a web page (here: confirming by link) must let them withdraw there too: open to anyone without
// a login, name + contract + e-mail, a second button to confirm, and an acknowledgement of receipt
// by e-mail with content, date and time. Nobody is refused: whether the contract can be found and
// the period is kept is checked by hand afterwards.

export interface WithdrawalInput { name: string, contract: string, email: string }

/** The form; a German message to the customer if something is missing. */
export function withdrawalFromBody(body: Record<string, unknown>): WithdrawalInput | string {
  const name = cleanText(body.name, 150)
  const contract = cleanText(body.contract, 500)
  const email = typeof body.email === 'string' ? body.email.trim() : ''
  if (name === null) return 'Bitte tragen Sie Ihren Namen ein.'
  if (contract === null) return 'Bitte geben Sie an, welchen Vertrag Sie widerrufen.'
  if (!isEmail(email)) return 'Bitte tragen Sie eine gültige E-Mail-Adresse ein. Dorthin schicken wir die Eingangsbestätigung.'
  return { name, contract, email }
}

export class WithdrawalRepository {
  constructor(private readonly pool: Pool) {}

  async create(input: WithdrawalInput, signatureId: number | null, now: string): Promise<number> {
    return (await exec(this.pool, 'INSERT INTO contract_withdrawals (signature_id, name, contract, email, received_at) VALUES (?, ?, ?, ?, ?)',
      [signatureId, input.name, input.contract, input.email, now])).insertId
  }

  async markConfirmed(id: number, now: string): Promise<void> {
    await exec(this.pool, 'UPDATE contract_withdrawals SET confirmed_at = ? WHERE id = ?', [now, id])
  }

  list(): Promise<ContractWithdrawal[]> {
    return rows(this.pool, `SELECT id, signature_id AS signatureId, name, contract, email, received_at AS receivedAt, confirmed_at AS confirmedAt
      FROM contract_withdrawals ORDER BY id DESC LIMIT 200`)
  }
}

const declaration = (w: WithdrawalInput, at: string, timezone: string): string => [
  `Erklärung: Hiermit widerrufe ich den folgenden Vertrag: ${w.contract}`,
  `Name: ${w.name}`,
  `E-Mail: ${w.email}`,
  `Eingegangen am: ${localTime(at, timezone)} Uhr`,
].join('\n')

/** The acknowledgement of receipt for the consumer. */
export function withdrawalReceipt(w: WithdrawalInput, at: string, timezone: string, settings: CompanySettings | null): { subject: string, text: string } {
  return {
    subject: 'Eingangsbestätigung Ihres Widerrufs',
    text: ['Guten Tag,', '', 'Ihr Widerruf ist bei uns eingegangen:', '', declaration(w, at, timezone), '', 'Wir melden uns bei Ihnen.', '', 'Mit freundlichen Grüßen', settings?.contactName ?? settings?.ownerName ?? '', settings?.name ?? ''].join('\n').trim(),
  }
}

/** The note to the company. */
export function withdrawalNote(w: WithdrawalInput, at: string, timezone: string, matched: boolean): { subject: string, text: string } {
  return {
    subject: `Widerruf eingegangen: ${w.name.replace(/\s+/g, ' ')}`,
    text: [declaration(w, at, timezone), '', matched ? 'Der Widerruf kam über den Link des Vertrags.' : 'Der Widerruf kam ohne den Link des Vertrags. Bitte ordne ihn selbst zu.',
      'Arbeite an diesem Auftrag vorerst nicht weiter. Du findest den Widerruf im ERP unter „Unterschriften“.'].join('\n'),
  }
}
