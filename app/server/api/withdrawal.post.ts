import { WithdrawalRepository, withdrawalFromBody, withdrawalNote, withdrawalReceipt } from '../lib/erp/withdrawals'
import { ContactLimiter } from '../lib/website/contact'

/** Generous, because nobody may be kept from withdrawing, but no mail flood to strange addresses. */
const limiter = new ContactLimiter(5, 40)

// The online withdrawal function (server/lib/erp/withdrawals.ts). Works without a link too.
export default defineEventHandler(async (event) => {
  const body = await readObject(event)
  const input = withdrawalFromBody(body)
  if (typeof input === 'string') refuse(input)
  if (!limiter.allow(clientIp(event), Math.floor(Date.now() / 1000))) {
    throw createError({ statusCode: 429, statusMessage: 'Gerade gehen zu viele Anfragen ein. Bitte schicken Sie uns Ihren Widerruf per E-Mail.' })
  }
  const erp = useErp(event)
  const repository = new WithdrawalRepository(erp.pool)
  const found = await signatureOfLink(event, body.token)
  // Only something that was agreed can be withdrawn; an unconfirmed offer is no contract.
  const signatureId = found?.signedAt ? found.id : null
  const at = erp.now()
  const id = await repository.create(input, signatureId, at)
  const settings = await erp.master.settings()
  const from = settings?.mailFromOrder ?? settings?.mailFrom ?? null
  let receipt = false
  if (from !== null) {
    try {
      await erp.mail({ from, to: input.email, replyTo: settings?.email ?? null, ...withdrawalReceipt(input, at, erp.timezone, settings), attachments: [] })
      await repository.markConfirmed(id, erp.now())
      receipt = true
    }
    catch (e) {
      console.error('[cockpit erp] withdrawal receipt:', (e as Error).message)
    }
  }
  await noteToCompany(event, settings, withdrawalNote(input, at, erp.timezone, signatureId !== null), input.email)
  return { receivedAt: at, receipt }
})
