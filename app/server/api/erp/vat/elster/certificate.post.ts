// Upload of the ELSTER certificate file (.pfx from Mein ELSTER), multipart field "certificate".
// It is stored encrypted with the app key. Its PIN is asked for at every transmission and never stored.
export default defineEventHandler(async (event) => {
  await requireUser(event)
  const { erp, repo } = useElster(event)
  const file = (await readMultipartFormData(event))?.find(part => part.name === 'certificate')
  if (file === undefined || file.data.length === 0) refuse('Bitte die Zertifikatsdatei (.pfx) wählen.')
  if (file.data.length > 100_000) refuse('Die Datei ist zu groß für ein ELSTER-Zertifikat.')
  // A PKCS#12 file is a DER SEQUENCE: it starts with 0x30.
  if (file.data[0] !== 0x30) refuse('Das ist keine Zertifikatsdatei (.pfx).')
  const name = (file.filename ?? 'zertifikat.pfx').slice(0, 190)
  await repo.saveCertificate(name, file.data, erp.now())
  return { message: 'Zertifikat gespeichert. Die PIN gibst du bei jedem Versand neu ein.' }
})
