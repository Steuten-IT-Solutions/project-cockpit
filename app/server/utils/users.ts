import type { H3Event } from 'h3'
import type { InvitationResult } from '#shared/types/users'
import { UserChangeError, type User } from '../lib/auth'
import { MailError } from '../lib/erp/mail'
import { invitationMail } from '../lib/users'

// Shared steps of the user administration routes (server/api/users). Auto-imported by Nuxt.

/** Runs a change of users; a broken rule (e.g. the last super user) becomes a 422 answer. */
export async function userAction<T>(action: () => Promise<T>): Promise<T> {
  try {
    return await action()
  }
  catch (e) {
    if (e instanceof UserChangeError) refuse(e.message)
    throw e
  }
}

/** The user of the route's :id; 404 if there is none. */
export async function userParam(event: H3Event): Promise<User> {
  const user = await useCockpit(event).users.findById(idParam(event))
  if (user === null) throw createError({ statusCode: 404, statusMessage: 'Diesen Benutzer gibt es nicht.' })
  return user
}

/**
 * Creates a new invitation link and e-mails it when the user has an address. The link is also
 * returned, so the super user can pass it on another way (or when the e-mail failed).
 */
export async function inviteUser(event: H3Event, user: User, createdBy: number): Promise<InvitationResult> {
  const { users, log } = useCockpit(event)
  const { token, expiresAt } = await users.invite(user.id, createdBy)
  const link = `${invitationOrigin(event)}/invite?token=${token}`
  await log.record('user_invited', user.id, clientIp(event))
  if (user.email === null) {
    return { message: 'Einladungslink erstellt. Gib ihn der Person weiter; er gilt 48 Stunden.', link, expiresAt, mailed: false }
  }
  const erp = useErp(event)
  const settings = await erp.master.settings()
  const from = erp.config.alerts?.from ?? settings?.mailFrom ?? settings?.email ?? null
  if (from === null || from === '') {
    return { message: 'Einladungslink erstellt. Es ist kein Absender eingerichtet, gib den Link bitte selbst weiter.', link, expiresAt, mailed: false }
  }
  const mail = invitationMail(user, link, settings?.name || 'Steuten IT Solutions')
  try {
    await erp.mail({ from, to: user.email, subject: mail.subject, text: mail.text, attachments: [] })
  }
  catch (e) {
    const reason = e instanceof MailError ? e.message : 'Der Versand ist fehlgeschlagen.'
    console.error('[cockpit users] invitation mail:', (e as Error).message)
    return { message: `Einladungslink erstellt, aber die E-Mail ging nicht raus: ${reason} Gib den Link bitte selbst weiter.`, link, expiresAt, mailed: false }
  }
  return { message: `Einladung an ${user.email} gesendet. Der Link gilt 48 Stunden.`, link, expiresAt, mailed: true }
}

/**
 * The address the link points to: the host the super user works on right now (Apache passes it
 * on unchanged and serves only the cockpit's own host names), so the link fits the current domain.
 */
function invitationOrigin(event: H3Event): string {
  const host = getRequestHeader(event, 'host')
  if (host === undefined || host === '') return cockpitConfig(event).baseUrl
  return `${useRuntimeConfig(event).secureCookies ? 'https' : 'http'}://${host}`
}
