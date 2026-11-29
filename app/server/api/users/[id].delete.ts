// DELETE /api/users/:id – only for a user who never set up the access (e.g. a typo in the
// username). Everyone else is disabled instead, so the security log keeps its name.
export default defineEventHandler(async (event) => {
  const user = await userParam(event)
  if (!(await useCockpit(event).users.deleteInvited(user.id))) {
    refuse('Nur Benutzer, die ihren Zugang noch nie eingerichtet haben, lassen sich löschen. Deaktiviere ihn stattdessen.')
  }
  return { message: `${user.username} gelöscht.` }
})
