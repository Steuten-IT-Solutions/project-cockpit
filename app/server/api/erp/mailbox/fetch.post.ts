import { fetchedMailbox, fetchIncomingMail, fetchSummary } from '../../../lib/erp/mailbox'

// "Jetzt abrufen": fetches the mailbox at once instead of waiting for the background job.
export default defineEventHandler(async (event) => {
  await requireUser(event)
  const erp = useErp(event)
  const result = await erpAction(() => fetchIncomingMail(erp.pool, erp.crypto, erp.engine, erp.now(), undefined, erp.graph))
  if (result === null) {
    const configured = (await fetchedMailbox(erp.pool, erp.crypto, erp.graph)) !== null
    refuse(configured ? 'Das Postfach wird gerade schon abgerufen. Bitte versuche es gleich noch einmal.' : 'Bitte richte zuerst das Postfach ein.')
  }
  return { ...result, message: fetchSummary(result) }
})
