import { describe, expect, it } from 'vitest'
import { mailText, reminderText } from '../../shared/lib/erp'
import { addressee, fullName, greeting, splitName } from '../../shared/lib/personName'

describe('person names', () => {
  it('splits a full name at the last space, like migration 0045', () => {
    expect(splitName('Markus Reiners')).toEqual({ firstName: 'Markus', lastName: 'Reiners' })
    expect(splitName('  Max  von   Müller ')).toEqual({ firstName: 'Max von', lastName: 'Müller' })
    expect(splitName('Cher')).toEqual({ firstName: null, lastName: 'Cher' })
    expect(splitName(' ')).toEqual({ firstName: null, lastName: null })
  })

  it('builds the full name from what is there', () => {
    expect(fullName('Max', 'Müller')).toBe('Max Müller')
    expect(fullName(null, 'Müller')).toBe('Müller')
    expect(fullName(' ', null)).toBe('')
  })

  it('greets formally, with the salutation only when one is stored', () => {
    expect(greeting('de', { salutation: 'mr', firstName: 'Max', lastName: 'Müller' })).toBe('Sehr geehrter Herr Müller,')
    expect(greeting('de', { salutation: 'ms', firstName: null, lastName: 'Müller' })).toBe('Sehr geehrte Frau Müller,')
    expect(greeting('en', { salutation: 'ms', firstName: 'Erika', lastName: 'Müller' })).toBe('Dear Ms Müller,')
    expect(greeting('de', { salutation: null, firstName: 'Max', lastName: 'Müller' })).toBe('Guten Tag Max Müller,')
    expect(greeting('en', { salutation: null, firstName: 'Max', lastName: 'Müller' })).toBe('Dear Max Müller,')
    expect(greeting('de', null)).toBe('Sehr geehrte Damen und Herren,')
    expect(greeting('en', { salutation: 'mr', firstName: null, lastName: null })).toBe('Dear Sir or Madam,')
  })

  it('greets the private customer or the company\'s contact person', () => {
    const none = { salutation: null, firstName: null, lastName: null, contactSalutation: null, contactFirstName: null, contactLastName: null }
    expect(addressee({ ...none, kind: 'private', salutation: 'mr', lastName: 'Gewiss' })).toEqual({ salutation: 'mr', firstName: null, lastName: 'Gewiss' })
    expect(addressee({ ...none, kind: 'business', contactSalutation: 'mr', contactFirstName: 'Markus', contactLastName: 'Reiners' }))
      .toEqual({ salutation: 'mr', firstName: 'Markus', lastName: 'Reiners' })
    expect(addressee({ ...none, kind: 'business' })).toBeNull()
  })

  it('fills {anrede} into mail texts and reminders', () => {
    const values = { kind: 'invoice' as const, language: 'de' as const, number: 'R-2026-0001', grossCents: 13500, dueDate: '2026-12-10', sender: 'Christian' }
    expect(mailText(null, { ...values, person: { salutation: 'mr', firstName: 'Markus', lastName: 'Reiners' } })).toMatch(/^Sehr geehrter Herr Reiners,\n\nanbei/)
    expect(mailText(null, values)).toMatch(/^Sehr geehrte Damen und Herren,\n/)
    expect(mailText('{anrede}\nHallo', { ...values, language: 'en' })).toBe('Dear Sir or Madam,\nHallo')
    const reminder = { level: 1, number: 'R-2026-0001', issueDate: '2026-11-01', dueDate: '2026-11-15', openCents: 100, newDueDate: '2026-12-18', sellerName: 'S', iban: 'DE89370400440532013000', contactName: null }
    expect(reminderText({ ...reminder, person: { salutation: 'ms', firstName: null, lastName: 'Kunde' } })).toMatch(/^Sehr geehrte Frau Kunde,\n/)
    expect(reminderText(reminder, 'en')).toMatch(/^Dear Sir or Madam,\n/)
  })
})
