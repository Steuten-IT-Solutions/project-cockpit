export default defineEventHandler(async (event) => {
  await requireUser(event)
  const key = await requireUpdateKey(event)
  if (!await updateKeys(event).deleteUnused(key.id)) refuse('Dieser Schlüssel wird schon benutzt. Du kannst ihn sperren.')
  return { message: `Schlüssel von ${key.name} gelöscht.` }
})
