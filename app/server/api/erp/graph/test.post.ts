// "Verbindung testen": signs in at Microsoft with the certificate; a new certificate that
// works becomes the active one.
export default defineEventHandler(async (event) => {
  await requireUser(event)
  const erp = useErp(event)
  try {
    return { message: await erp.graph.test(erp.now()) }
  }
  catch (e) {
    refuse((e as Error).message)
  }
})
