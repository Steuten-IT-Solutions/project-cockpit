// Frees the place of an installation, e.g. after a move to another webspace. If it asks again, it takes the place again.
export default defineEventHandler(async (event) => {
  await requireUser(event)
  const { id } = await requireUpdateKey(event)
  if (!await updateKeys(event).removeInstallation(id, getRouterParam(event, 'installation') ?? '')) refuse('Diese Installation gibt es hier nicht mehr.')
  return { message: 'Platz freigegeben.' }
})
