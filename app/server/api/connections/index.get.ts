// "Verbundene Apps": the programs (e.g. Claude) the user allowed to read the ERP through /mcp.
export default defineEventHandler(async (event) => {
  const user = await requireUser(event)
  return { connections: await useOAuth(event).connections(user.id) }
})
