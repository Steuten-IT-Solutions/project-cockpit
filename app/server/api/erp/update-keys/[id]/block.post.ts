/** { blocked: true } blocks the key, false allows it again. */
export default defineEventHandler(async (event) => {
  await requireUser(event)
  const key = await requireUpdateKey(event)
  const blocked = (await readObject(event)).blocked === true
  await updateKeys(event).block(key.id, blocked ? useErp(event).now() : null)
  return { message: blocked ? `${key.name} gesperrt. Die App läuft weiter, bekommt aber keine Updates.` : `${key.name} wieder freigegeben.` }
})
