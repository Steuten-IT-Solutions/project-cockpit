import { describe, expect, it } from 'vitest'
import { removalEffect } from '../../server/lib/erp/orderAppointments'

describe('removalEffect', () => {
  const open = { signedAt: null, withdrawnAt: null }
  const signed = { signedAt: '2027-01-01 10:00:00', withdrawnAt: null }
  it('discards an unconfirmed order only with its last appointment', () => {
    expect(removalEffect(open, 0, true)).toBe('discard')
    expect(removalEffect(open, 1, true)).toBe('rename')
    expect(removalEffect(open, 1, false)).toBe('none')
  })
  it('never touches a confirmed order, but says so when no appointment is left', () => {
    expect(removalEffect(signed, 0, true)).toBe('contract')
    expect(removalEffect(signed, 1, true)).toBe('none')
    expect(removalEffect({ ...signed, withdrawnAt: '2027-01-02 10:00:00' }, 0, true)).toBe('none')
  })
})
