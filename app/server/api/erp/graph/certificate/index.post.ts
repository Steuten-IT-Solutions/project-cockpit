// Makes a new key and certificate for the Entra app. The private key stays on the server;
// the page offers the public certificate to download and upload in the Entra portal.
export default defineEventHandler(async (event) => {
  await requireUser(event)
  const erp = useErp(event)
  const certificate = await erp.graph.createCertificate(new Date(), erp.now())
  return { certificate, message: 'Zertifikat erzeugt. Lade es herunter und dann in der App-Registrierung bei Microsoft hoch.' }
})
