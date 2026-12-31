import { validSlug } from '#shared/lib/updateKeys'

export default defineEventHandler(async (event) => {
  await requireUser(event)
  const erp = useErp(event)
  const keys = updateKeys(event)
  const body = await readObject(event)
  const input = keyInput(body)
  const org = companyOrg(event)
  if (org === null) refuse('In den Einstellungen des Servers fehlt der Abschnitt „releases“ oder „status_reports“.')
  // A company with a repository of its own keeps that identity, so its history stays together.
  const project = (await keys.contracts()).find(c => c.id === input.subscriptionId)?.repo ?? null
  const repo = project !== null && project.toLowerCase().startsWith(`${org.toLowerCase()}/`) ? project : null
  const slug = typeof body.slug === 'string' ? body.slug.trim() : ''
  if (repo === null && !validSlug(slug)) refuse('Die Kennung darf nur Buchstaben ohne Umlaute, Ziffern, Punkt, Binde- und Unterstrich enthalten.')
  const kompanie = repo ?? `${org}/${slug}`
  const problem = await keys.problem(input, null, kompanie)
  if (problem !== null) refuse(problem)
  const { id, key } = await keys.create(kompanie, input, erp.crypto, erp.now())
  return { id, key, message: `Schlüssel für ${input.name} angelegt.` }
})
