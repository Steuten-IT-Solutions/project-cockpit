import { generateKeyPairSync } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { euro } from '../../shared/lib/erp'
import { appText, type ContractSource, contractState, mergeVariable, parseVariable, pickContract, renews, UNLIMITED } from '../../shared/lib/maintenance'
import { GitHubClient, type HttpTransport } from '../../server/lib/github/client'
import { MaintenanceVariableSync, VARIABLE, type VariableState, type VariableStore } from '../../server/lib/github/maintenanceVariable'
import { contractAnswer } from '../../server/lib/status/receiver'

const yearly: ContractSource = {
  active: true, renews: true, intervalMonths: 12, nextDate: '2027-01-01', endDate: null, free: false,
  lines: [{ quantityMilli: 1000, unitPriceCents: 12000, vatRate: 0, discountBp: 0 }],
}

describe('maintenance contracts', () => {
  it('runs until the day before the next invoice and renews for the amount of the lines', () => {
    const state = contractState(yearly)
    expect(state).toEqual({ until: '2026-12-31', renewal: { date: '2027-01-01', months: 12, amountCents: 12000 } })
    expect(appText(state)).toBe(`Der Wartungsvertrag verlängert sich am 01.01.2027 um 12 Monate für ${euro(12000)}.`)
    expect(appText(contractState({ ...yearly, intervalMonths: 1 }))).toBe(`Der Wartungsvertrag verlängert sich am 01.01.2027 um 1 Monat für ${euro(12000)}.`)
    // Gross: with VAT the app shows what the company pays.
    expect(contractState({ ...yearly, lines: [{ ...yearly.lines[0]!, vatRate: 19 }] }).renewal?.amountCents).toBe(14280)
  })

  it('ends when renewal is off, paused or past the end date', () => {
    for (const s of [{ ...yearly, renews: false }, { ...yearly, active: false }, { ...yearly, endDate: '2026-12-01' }]) {
      expect(renews(s)).toBe(false)
      expect(appText(contractState(s))).toBe('Der Wartungsvertrag läuft am 31.12.2026 aus.')
    }
    // The end date is the last start of a period: a period starting on it is still billed.
    expect(renews({ ...yearly, endDate: '2027-01-01' })).toBe(true)
  })

  it('takes the contract reaching furthest', () => {
    const old = contractState({ ...yearly, renews: false, nextDate: '2026-01-01' })
    const current = contractState(yearly)
    expect(pickContract([old, current])).toBe(current)
    expect(pickContract([current, old])).toBe(current)
    expect(pickContract([])).toBeNull()
  })

  it('never invoices a free contract and keeps maintenance without end', () => {
    const free = { ...yearly, free: true }
    expect(renews(free)).toBe(false)
    expect(contractState(free)).toEqual({ until: UNLIMITED, renewal: null })
    expect(appText(contractState(free))).toBe('Ablauf Wartungsvertrag: unbefristet.')
    // It reaches furthest, whatever else the app has.
    expect(pickContract([contractState(yearly), contractState(free)])).toEqual({ until: UNLIMITED, renewal: null })
    // Paused, it ends like any other contract.
    expect(appText(contractState({ ...free, active: false }))).toBe('Der Wartungsvertrag läuft am 31.12.2026 aus.')
    // The variable gets the word the template's wartung.php knows.
    expect(mergeVariable('', new Map([['marinekompanie-app', contractState(free).until]]), [])).toBe('marinekompanie-app unbefristet')
  })

  it('answers the app with cents and currency', () => {
    expect(contractAnswer(contractState(yearly))).toEqual({ until: '2026-12-31', renewal: { date: '2027-01-01', months: 12, amountCents: 12000, currency: 'EUR' } })
    expect(contractAnswer(contractState({ ...yearly, renews: false }))).toEqual({ until: '2026-12-31', renewal: null })
  })
})

describe('KOMPANIE_WARTUNG', () => {
  const current = '# Repo                     Wartung bis\nkompanie-musterstadt       2026-06-30\n\nkompanie-beispieldorf      unbefristet\n'

  it('replaces managed lines in place and keeps everything else', () => {
    const next = mergeVariable(current, new Map([['kompanie-musterstadt', '2027-06-30']]), [])
    expect(next).toBe('# Repo                     Wartung bis\nkompanie-musterstadt 2027-06-30\n\nkompanie-beispieldorf      unbefristet')
  })

  it('adds new apps at the end and removes contracts deleted since the last write', () => {
    const next = mergeVariable(current, new Map([['kompanie-neu', '2027-01-31']]), ['kompanie-musterstadt'])
    expect(next).toBe('# Repo                     Wartung bis\n\nkompanie-beispieldorf      unbefristet\nkompanie-neu 2027-01-31')
  })

  it('compares names like wartung.php (owner and case do not matter) and never writes a name twice', () => {
    const next = mergeVariable('Org/Kompanie-Musterstadt 2026-01-01\nkompanie-musterstadt 2026-02-01', new Map([['kompanie-musterstadt', '2027-01-01']]), [])
    expect(next).toBe('kompanie-musterstadt 2027-01-01')
    expect(parseVariable(next)).toEqual([{ repo: 'kompanie-musterstadt', until: '2027-01-01' }])
  })
})

describe('variable sync', () => {
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
  const PEM = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString()
  class Memory implements VariableStore {
    state: VariableState | null = null
    async get() {
      return this.state
    }

    async save(_name: string, s: VariableState) {
      this.state = s
    }
  }
  const contracts = async () => new Map([['Org/Kompanie-Musterstadt', contractState(yearly)]])

  function github(variable: { status: number, value?: string }, write = 204) {
    const calls: [string, string, string][] = []
    const transport: HttpTransport = async (method, url, _headers, body = '') => {
      const path = url.replace('https://api.github.com', '')
      calls.push([method, path, body])
      const answer = (status: number, json: unknown) => ({ status, headers: {}, body: JSON.stringify(json) })
      if (path === '/app/installations?per_page=100') return answer(200, [{ id: 7, account: { login: 'Org' } }])
      if (path === '/app/installations/7/access_tokens') return answer(201, { token: 'ghs_template' })
      if (method === 'GET' && path === `/repos/Org/Kompanie-App-Template/actions/variables/${VARIABLE}`) return answer(variable.status, { name: VARIABLE, value: variable.value })
      return answer(write, {})
    }
    return { calls, client: new GitHubClient('Iv23test', PEM, 'https://api.github.com', transport) }
  }

  it('does nothing without contracts', async () => {
    const { calls, client } = github({ status: 200, value: 'x 2026-01-01' })
    expect(await new MaintenanceVariableSync(client, new Memory(), async () => new Map(), 'Org/Kompanie-App-Template').run(1, 'now')).toBeNull()
    expect(calls).toEqual([])
  })

  it('creates the variable with a token for the template repository only', async () => {
    const { calls, client } = github({ status: 404 }, 201)
    const store = new Memory()
    expect(await new MaintenanceVariableSync(client, store, contracts, 'Org/Kompanie-App-Template').run(1, '2026-11-29 21:00:00')).toEqual({ changed: true, entries: 1 })
    expect(JSON.parse(calls[1]![2])).toEqual({ repositories: ['Kompanie-App-Template'] })
    expect(calls[3]).toEqual(['POST', '/repos/Org/Kompanie-App-Template/actions/variables', JSON.stringify({ name: VARIABLE, value: 'kompanie-musterstadt 2026-12-31' })])
    expect(store.state).toMatchObject({ managed: ['kompanie-musterstadt'], value: 'kompanie-musterstadt 2026-12-31', error: null })
  })

  it('updates only when the value changes', async () => {
    const same = github({ status: 200, value: 'kompanie-musterstadt 2026-12-31' })
    expect(await new MaintenanceVariableSync(same.client, new Memory(), contracts, 'Org/Kompanie-App-Template').run(1, 'now')).toEqual({ changed: false, entries: 1 })
    expect(same.calls.map(c => c[0])).toEqual(['GET', 'POST', 'GET'])
    const other = github({ status: 200, value: 'kompanie-musterstadt 2026-01-31\nandere 2027-01-01' })
    await new MaintenanceVariableSync(other.client, new Memory(), contracts, 'Org/Kompanie-App-Template').run(1, 'now')
    expect(other.calls[3]).toEqual(['PATCH', `/repos/Org/Kompanie-App-Template/actions/variables/${VARIABLE}`, JSON.stringify({ name: VARIABLE, value: 'kompanie-musterstadt 2026-12-31\nandere 2027-01-01' })])
  })

  it('records a missing permission for the ERP page', async () => {
    const { client } = github({ status: 403 })
    const store = new Memory()
    await expect(new MaintenanceVariableSync(client, store, contracts, 'Org/Kompanie-App-Template').run(1, 'now')).rejects.toThrow('Variables: Read and write')
    expect(store.state?.error).toContain('Variables: Read and write')
  })
})
