import { describe, expect, it } from 'vitest'
import { isActive, type User } from '../../server/lib/auth'
import { invitationMail, managedUser, profileFromInput } from '../../server/lib/users'

const user: User = {
  id: 2, username: 'anna', firstName: 'Anna', lastName: 'Muster', roles: 'sales', email: 'anna@example.com', passwordHash: '$argon2id$x', totpSecretEnc: 'enc',
  totpLastStep: 1, createdAt: '2026-11-29 20:00:00', lastLoginAt: null, disabledAt: null,
}

describe('profileFromInput', () => {
  it('accepts a complete form', () => {
    expect(profileFromInput({ firstName: ' Anna ', lastName: ' Muster ', email: ' anna@example.com ', roles: ['purchasing', 'sales'] }))
      .toEqual({ firstName: 'Anna', lastName: 'Muster', email: 'anna@example.com', roles: ['sales', 'purchasing'] })
    expect(profileFromInput({ firstName: 'Anna', lastName: 'Muster', email: '', roles: ['super'] })).toEqual({ firstName: 'Anna', lastName: 'Muster', email: null, roles: ['super'] })
  })

  it('names the first problem', () => {
    expect(profileFromInput({ firstName: '', roles: ['sales'] })).toMatch(/Vornamen/)
    expect(profileFromInput({ firstName: 'x'.repeat(65), roles: ['sales'] })).toMatch(/64 Zeichen/)
    expect(profileFromInput({ firstName: 'Anna', roles: ['sales'] })).toMatch(/Nachnamen/)
    const named = { firstName: 'Anna', lastName: 'Muster' }
    expect(profileFromInput({ ...named, email: 'kein-at', roles: ['sales'] })).toMatch(/E-Mail/)
    expect(profileFromInput({ ...named, roles: [] })).toMatch(/mindestens eine Rolle/)
    expect(profileFromInput({ ...named, roles: ['admin'] })).toBe('Unbekannte Rolle.')
  })
})

describe('user status', () => {
  it('is active only when set up and not disabled', () => {
    expect(isActive(user)).toBe(true)
    expect(isActive({ ...user, passwordHash: '' })).toBe(false)
    expect(isActive({ ...user, disabledAt: '2026-11-29 21:00:00' })).toBe(false)
    expect(managedUser(user, null)).toMatchObject({ status: 'active', roles: ['sales'] })
    expect(managedUser({ ...user, passwordHash: '' }, '2026-12-01 20:00:00')).toMatchObject({ status: 'invited', inviteExpiresAt: '2026-12-01 20:00:00' })
    expect(managedUser({ ...user, disabledAt: '2026-11-29 21:00:00' }, null).status).toBe('disabled')
    // Nothing secret leaves the server.
    expect(Object.keys(managedUser(user, null))).not.toContain('passwordHash')
  })
})

describe('invitationMail', () => {
  it('greets, names username and roles and contains the link', () => {
    const mail = invitationMail(user, 'https://intern.example/invite?token=abc', 'Steuten IT Solutions')
    expect(mail.subject).toBe('Dein Zugang zum ERP von Steuten IT Solutions')
    expect(mail.text).toContain('Hallo Anna,')
    expect(mail.text).toContain('Dein Benutzername: anna')
    expect(mail.text).toContain('Deine Rollen: Verkauf')
    expect(mail.text).toContain('https://intern.example/invite?token=abc')
    expect(invitationMail({ ...user, firstName: null }, 'x', 'Firma').text.startsWith('Hallo,')).toBe(true)
  })
})
