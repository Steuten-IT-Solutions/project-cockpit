// Microsoft 365 (Graph) as shown on the settings page; private keys never leave the server.
export default defineEventHandler(async (event) => {
  await requireUser(event)
  return useErp(event).graph.settings()
})
