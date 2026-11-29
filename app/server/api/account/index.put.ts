// Saves the logged-in user's own data. For now only the first name for the greeting on the
// start page; empty removes it (then the greeting falls back to the username, see firstNameOf).
export default defineEventHandler(async (event) => {
  const user = await requireUser(event)
  const body = await readObject(event)
  const firstName = typeof body.firstName === 'string' ? body.firstName.trim() : ''
  if (firstName.length > 64) refuse('Der Vorname darf höchstens 64 Zeichen lang sein.')
  await useCockpit(event).users.setFirstName(user.id, firstName === '' ? null : firstName)
  return { message: firstName === '' ? 'Vorname entfernt.' : 'Vorname gespeichert.' }
})
