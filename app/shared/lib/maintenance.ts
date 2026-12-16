import { addDays, day, euro, type Line, totals } from './erp'

// Maintenance contracts of the company apps (Kompanie-Apps). A contract is a recurring
// invoice marked as maintenance, linked to the app's repository through its project.
//
// Two places get the contract from here:
// - the variable KOMPANIE_WARTUNG of the template repository (one line "repo date" per
//   company app): only apps with running maintenance get new versions (the template's
//   scripts/wartung.php reads it);
// - the company app itself, in the signed answer to its hourly status report: admins see
//   when maintenance renews and for which amount, or when it ends.
//
// "Maintenance until" is the last day already invoiced: the day before the next invoice.
// While the contract renews, the background job creates the next draft on that date and
// the date moves on by the interval, so the variable follows within 15 minutes.
//
// A free contract ("kostenlos") is the exception: it never creates invoices and maintenance
// has no end, written as "unbefristet" like the template's wartung.php expects.

/** "Maintenance until" of a free contract: the word the template's wartung.php knows. */
export const UNLIMITED = 'unbefristet'

/** The fields of a recurring invoice that decide the contract's state. */
export interface ContractSource {
  active: boolean
  renews: boolean
  intervalMonths: number
  nextDate: string
  endDate: string | null
  /** Free of charge and without end: no invoices, maintenance "unbefristet". */
  free: boolean
  lines: Pick<Line, 'quantityMilli' | 'unitPriceCents' | 'vatRate' | 'discountBp'>[]
}

export interface ContractState {
  /** Last day with maintenance so far (YYYY-MM-DD), or UNLIMITED for a free contract. */
  until: string
  /** null: the contract is not renewed (switched off, paused or past its end date). */
  renewal: { date: string, months: number, amountCents: number } | null
}

/** Does the contract still create invoices? Same rule as the background job (subscriptions.ts). */
export function renews(s: Pick<ContractSource, 'active' | 'renews' | 'nextDate' | 'endDate' | 'free'>): boolean {
  return s.active && s.renews && !s.free && (s.endDate === null || s.nextDate <= s.endDate)
}

/** Is this a free contract without end? Switched off (inactive), it ends like any other. */
export function unlimited(state: ContractState): boolean {
  return state.until === UNLIMITED
}

export function contractState(s: ContractSource): ContractState {
  // Paused (inactive) still means "no more maintenance", also for a free contract.
  if (s.free && s.active) return { until: UNLIMITED, renewal: null }
  return {
    until: addDays(s.nextDate, -1),
    renewal: renews(s) ? { date: s.nextDate, months: s.intervalMonths, amountCents: totals(s.lines).gross } : null,
  }
}

/** Several contracts of one app (e.g. an old and a new one): the one reaching furthest counts. */
export function pickContract(states: ContractState[]): ContractState | null {
  // A free contract without end reaches furthest of all.
  const free = states.find(unlimited)
  if (free !== undefined) return free
  let best: ContractState | null = null
  for (const s of states) {
    const key = s.renewal?.date ?? s.until
    const bestKey = best === null ? '' : (best.renewal?.date ?? best.until)
    if (best === null || key > bestKey || (key === bestKey && s.renewal !== null && best.renewal === null)) best = s
  }
  return best
}

function months(n: number): string {
  return n === 1 ? '1 Monat' : `${n} Monate`
}

/** What the app shows its admins, for the preview in the ERP (the app has its own texts). */
export function appText(state: ContractState): string {
  // The app shows this line from the update list (wartungsabo.ts in the template).
  if (unlimited(state)) return 'Ablauf Wartungsvertrag: unbefristet.'
  if (state.renewal !== null) {
    return `Der Wartungsvertrag verlängert sich am ${day(state.renewal.date)} um ${months(state.renewal.months)} für ${euro(state.renewal.amountCents)}.`
  }
  return `Der Wartungsvertrag läuft am ${day(state.until)} aus.`
}

/** The repository name as the template's scripts/wartung.php compares it: without owner, lower case. */
export function repoKey(repo: string): string {
  return (repo.includes('/') ? repo.slice(repo.indexOf('/') + 1) : repo).toLowerCase()
}

/** Same rule as wartung.php: letters, digits, dot, underscore and dash. */
const REPO_NAME = /^[a-z0-9._-]+$/

/**
 * The new value of KOMPANIE_WARTUNG. Lines of repositories the ERP manages (`contracts`,
 * and `managedBefore` for contracts deleted since the last write) are replaced or removed;
 * every other line, comments and blank lines included, stays exactly as it was, so entries
 * made by hand in GitHub keep working. New entries are added at the end.
 */
export function mergeVariable(current: string, contracts: Map<string, string>, managedBefore: string[]): string {
  const wanted = new Map([...contracts].map(([repo, until]) => [repoKey(repo), { repo, until }]))
  const managed = new Set([...managedBefore.map(repoKey), ...wanted.keys()])
  const written = new Set<string>()
  const out: string[] = []
  for (const line of current.split(/\r?\n/)) {
    const trimmed = line.trim()
    const name = trimmed === '' || trimmed.startsWith('#') ? null : repoKey(trimmed.split(/\s+/)[0]!)
    if (name === null || !managed.has(name)) {
      out.push(line)
      continue
    }
    const entry = wanted.get(name)
    // A repository listed twice would stop the release workflows: keep only the first line.
    if (entry !== undefined && !written.has(name)) {
      out.push(`${entry.repo} ${entry.until}`)
      written.add(name)
    }
  }
  while (out.length > 0 && out[out.length - 1]!.trim() === '') out.pop()
  for (const [name, entry] of wanted) {
    if (!written.has(name)) out.push(`${entry.repo} ${entry.until}`)
  }
  return out.join('\n')
}

/** Repository names the ERP may write: what wartung.php accepts. */
export function validRepoName(repo: string): boolean {
  return REPO_NAME.test(repoKey(repo))
}

/** The entries of the variable (repository → value), for the overview in the ERP. */
export function parseVariable(text: string): { repo: string, until: string }[] {
  return text.split(/\r?\n/).flatMap((line) => {
    const t = line.trim()
    if (t === '' || t.startsWith('#')) return []
    const [repo, until] = t.split(/\s+/)
    return repo === undefined ? [] : [{ repo, until: until ?? '' }]
  })
}
