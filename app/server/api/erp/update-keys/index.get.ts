// The update keys of the company apps with contract and installations; never the keys themselves.
export default defineEventHandler(async (event) => {
  await requireUser(event)
  const keys = updateKeys(event)
  const [list, contracts, published] = await Promise.all([keys.list(), keys.contracts(), useUpdates(event)?.published() ?? null])
  return { keys: list, contracts, published, org: companyOrg(event), today: useErp(event).today() }
})
