import { describe, expect, it } from 'vitest'
import { customerFromBody } from '../../server/lib/erp/forms'
import { addressLine, customerForm, customerFormBody, customerFormNamed } from '../../shared/lib/customerForm'

describe('customer form', () => {
  const place = { street: 'Weg 1', postcode: '40668', city: 'Meerbusch' }

  it('takes the searched name for a company and for a person', () => {
    const form = { ...customerFormNamed('  Erika   von Muster '), ...place }
    expect(form).toMatchObject({ kind: 'business', name: 'Erika von Muster', firstName: 'Erika von', lastName: 'Muster' })
    // The server keeps only the name that fits the kind.
    expect(customerFromBody(customerFormBody(form), [])).toMatchObject({ kind: 'business', name: 'Erika von Muster', lastName: null, contactName: null })
    expect(customerFromBody(customerFormBody({ ...form, kind: 'private' }), [])).toMatchObject({ kind: 'private', name: 'Erika von Muster', firstName: 'Erika von', lastName: 'Muster', salutation: null })
  })

  it('stays empty without a search', () => {
    expect(customerFormNamed(' ')).toEqual(customerForm())
  })

  it('writes the address in one line', () => {
    expect(addressLine(place)).toBe('Weg 1, 40668 Meerbusch')
    expect(addressLine({ street: '', postcode: '', city: '' })).toBe('')
  })
})
