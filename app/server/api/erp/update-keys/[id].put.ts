export default defineEventHandler(async (event) => {
  await requireUser(event)
  const { id } = await requireUpdateKey(event)
  const input = keyInput(await readObject(event))
  const keys = updateKeys(event)
  const problem = await keys.problem(input, id, null)
  if (problem !== null) refuse(problem)
  await keys.update(id, input)
  return { message: `${input.name} gespeichert.` }
})
