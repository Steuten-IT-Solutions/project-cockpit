import type { Customer } from '../types/erp'
import { splitName } from './personName'

// The master data fields of a customer as the form holds them (components/CustomerFields.vue),
// used by the customer page and by the window "Neuer Kunde" of the customer selects.

/** Stands for "keine Anrede": a select cannot hold an empty value. */
export const NO_SALUTATION = 'none'

export interface CustomerForm {
  kind: string
  name: string
  salutation: string
  firstName: string
  lastName: string
  contactSalutation: string
  contactFirstName: string
  contactLastName: string
  street: string
  postcode: string
  city: string
  country: string
  language: string
  email: string
  vatId: string
}

/** The form filled with a customer, or empty for a new one. */
export function customerForm(c: Customer | null = null): CustomerForm {
  return {
    kind: c?.kind ?? 'business', name: c?.kind === 'private' ? '' : c?.name ?? '',
    salutation: c?.salutation ?? NO_SALUTATION, firstName: c?.firstName ?? '', lastName: c?.lastName ?? '',
    contactSalutation: c?.contactSalutation ?? NO_SALUTATION, contactFirstName: c?.contactFirstName ?? '', contactLastName: c?.contactLastName ?? '',
    street: c?.street ?? '', postcode: c?.postcode ?? '', city: c?.city ?? '',
    country: c?.country ?? 'DE', language: c?.language ?? 'de', email: c?.email ?? '', vatId: c?.vatId ?? '',
  }
}

/**
 * An empty form with the name typed into the search of a customer select. We do not know yet
 * whether it is a company or a person, so both are filled: the form shows the one of its kind,
 * and the server ignores the other.
 */
export function customerFormNamed(search: string): CustomerForm {
  const name = search.trim().replace(/\s+/g, ' ').slice(0, 100)
  const person = splitName(name)
  return { ...customerForm(), name, firstName: person.firstName ?? '', lastName: person.lastName ?? '' }
}

/** The form as the server expects it. */
export function customerFormBody<T extends CustomerForm>(form: T): T {
  const salutation = (value: string) => (value === NO_SALUTATION ? '' : value)
  return { ...form, salutation: salutation(form.salutation), contactSalutation: salutation(form.contactSalutation) }
}

/** The address in one line, e.g. "Weg 1, 40668 Meerbusch"; '' without one. */
export function addressLine(c: { street: string, postcode: string, city: string }): string {
  return [c.street.trim(), `${c.postcode} ${c.city}`.trim()].filter(p => p !== '').join(', ')
}
