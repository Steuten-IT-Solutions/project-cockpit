import { DEFAULT_MAIL_TEXTS } from '#shared/lib/language'

// Company data for the settings page (null until saved once), with the default e-mail
// text per language for empty fields.
export default defineEventHandler(async (event) => {
  await requireUser(event)
  return { settings: await useErp(event).master.settings(), defaultMailText: DEFAULT_MAIL_TEXTS.de, defaultMailTextEn: DEFAULT_MAIL_TEXTS.en }
})
