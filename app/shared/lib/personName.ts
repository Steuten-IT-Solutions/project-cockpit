import type { Language } from './language'

// Names of people at customers: a private customer, or the contact person (Ansprechpartner)
// of a company. They are stored as salutation, first and last name, so that e-mails can
// greet them ("Sehr geehrter Herr Müller,") and lists can sort by last name. The full name
// (customers.name / contact_name) is still stored too, because the address block and the
// e-invoice have a single name field; it is always built with fullName().

/** Stored salutation codes and how they read in the form. NULL in the database = none given. */
export const SALUTATIONS = { mr: 'Herr', ms: 'Frau' } as const

export type Salutation = keyof typeof SALUTATIONS

export function isSalutation(value: unknown): value is Salutation {
  return typeof value === 'string' && Object.hasOwn(SALUTATIONS, value)
}

export interface PersonName {
  salutation: Salutation | null
  firstName: string | null
  lastName: string | null
}

/** "Max Müller", or only the part that is there; '' if neither is. */
export function fullName(firstName: string | null, lastName: string | null): string {
  return [firstName, lastName].map(v => v?.trim() ?? '').filter(v => v !== '').join(' ')
}

/**
 * Splits a full name at the last space: "Max von Müller" → "Max von" + "Müller", a single
 * word is the last name. The same rule as migration 0045 for existing customers, and used
 * when an older caller (e.g. an MCP client) only sends one name.
 */
export function splitName(name: string): { firstName: string | null, lastName: string | null } {
  const clean = name.trim().replace(/\s+/g, ' ')
  if (clean === '') return { firstName: null, lastName: null }
  const at = clean.lastIndexOf(' ')
  return at < 0 ? { firstName: null, lastName: clean } : { firstName: clean.slice(0, at), lastName: clean.slice(at + 1) }
}

/**
 * The opening line of an e-mail to a person, formal ("Sie"/"Dear"): with a salutation
 * "Sehr geehrter Herr Müller," / "Dear Mr Müller,", with a name but no salutation (we do not
 * guess a gender) "Guten Tag Max Müller," / "Dear Max Müller,", and without a person the
 * general "Sehr geehrte Damen und Herren," / "Dear Sir or Madam,".
 */
export function greeting(language: Language, person: PersonName | null): string {
  const last = person?.lastName?.trim() ?? ''
  if (person !== null && last !== '' && person.salutation !== null) {
    if (language === 'en') return `Dear ${person.salutation === 'mr' ? 'Mr' : 'Ms'} ${last},`
    return person.salutation === 'mr' ? `Sehr geehrter Herr ${last},` : `Sehr geehrte Frau ${last},`
  }
  const name = person === null ? '' : fullName(person.firstName, person.lastName)
  if (name !== '') return language === 'en' ? `Dear ${name},` : `Guten Tag ${name},`
  return language === 'en' ? 'Dear Sir or Madam,' : 'Sehr geehrte Damen und Herren,'
}

/** Whom e-mails to a customer greet: the private customer itself, or a company's contact person. */
export function addressee(c: { kind: string } & PersonName & { contactSalutation: Salutation | null, contactFirstName: string | null, contactLastName: string | null }): PersonName | null {
  if (c.kind === 'private') return { salutation: c.salutation, firstName: c.firstName, lastName: c.lastName }
  if (c.contactLastName === null && c.contactFirstName === null) return null
  return { salutation: c.contactSalutation, firstName: c.contactFirstName, lastName: c.contactLastName }
}
