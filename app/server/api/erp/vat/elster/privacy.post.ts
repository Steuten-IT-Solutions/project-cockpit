// The owner confirms the privacy information the ERiC licence (§ 5) requires before use.
export default defineEventHandler(async (event) => {
  const user = await requireUser(event)
  const { erp, repo } = useElster(event)
  await repo.confirmPrivacy(user.id, erp.now())
  return { message: 'Kenntnisnahme gespeichert.' }
})
