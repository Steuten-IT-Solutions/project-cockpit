import { roleLabels, parseRoles, rolesFromInput } from '#shared/lib/access'
import { isEmail } from '#shared/lib/erp'
import type { ManagedUser } from '#shared/types/users'
import { isActive, type User, type UserProfile } from './auth'

// Pure helpers of the user administration (server/api/users): checking the form, the list
// entry and the text of the invitation e-mail. Unit tested in test/unit/users.test.ts.

/** The username rule of the first setup (server/lib/setup.ts accountError). */
export const USERNAME = /^[A-Za-z0-9._-]{3,64}$/

/** The checked profile of a form, or the German message of the first problem. */
export function profileFromInput(body: Record<string, unknown>): UserProfile | string {
  const firstName = typeof body.firstName === 'string' ? body.firstName.trim() : ''
  const lastName = typeof body.lastName === 'string' ? body.lastName.trim() : ''
  const email = typeof body.email === 'string' ? body.email.trim() : ''
  const roles = rolesFromInput(body.roles)
  if (firstName === '') return 'Bitte gib den Vornamen ein. Er erscheint in der Begrüßung.'
  if ([...firstName].length > 64) return 'Der Vorname darf höchstens 64 Zeichen lang sein.'
  if (lastName === '') return 'Bitte gib den Nachnamen ein.'
  if ([...lastName].length > 64) return 'Der Nachname darf höchstens 64 Zeichen lang sein.'
  if (email !== '' && (email.length > 255 || !isEmail(email))) return 'Die E-Mail-Adresse sieht nicht gültig aus.'
  if (roles === null) return 'Unbekannte Rolle.'
  if (roles.length === 0) return 'Bitte wähle mindestens eine Rolle.'
  return { firstName, lastName, email: email === '' ? null : email, roles }
}

export function managedUser(user: User, inviteExpiresAt: string | null): ManagedUser {
  return {
    id: user.id,
    username: user.username,
    firstName: user.firstName,
    lastName: user.lastName,
    email: user.email,
    roles: parseRoles(user.roles),
    status: user.disabledAt !== null ? 'disabled' : isActive(user) ? 'active' : 'invited',
    inviteExpiresAt,
    lastLoginAt: user.lastLoginAt,
    createdAt: user.createdAt,
  }
}

/** The invitation e-mail (plain text, German like the app). */
export function invitationMail(user: Pick<User, 'username' | 'firstName' | 'roles'>, link: string, company: string): { subject: string, text: string } {
  const hello = user.firstName === null || user.firstName === '' ? 'Hallo' : `Hallo ${user.firstName}`
  return {
    subject: `Dein Zugang zum ERP von ${company}`,
    text: `${hello},

du hast einen Zugang zum ERP von ${company} bekommen.

Dein Benutzername: ${user.username}
Deine Rollen: ${roleLabels(parseRoles(user.roles))}

Über diesen Link legst du dein Passwort fest und verbindest eine Authenticator-App (zum Beispiel Microsoft Authenticator):

${link}

Der Link gilt 48 Stunden und nur einmal. Ist er abgelaufen, bitte um einen neuen.

Falls du mit dieser E-Mail nichts anfangen kannst, ignoriere sie einfach.
`,
  }
}
