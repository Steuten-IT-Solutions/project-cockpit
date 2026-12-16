// Removes the stored ELSTER certificate (e.g. before uploading a renewed one).
export default defineEventHandler(async (event) => {
  await requireUser(event)
  const { erp, repo } = useElster(event)
  await repo.saveCertificate('', null, erp.now())
  return { message: 'Zertifikat entfernt.' }
})
