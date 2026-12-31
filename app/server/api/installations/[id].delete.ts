import { removable } from '#shared/lib/status'
import { InstallationRepository } from '../../lib/repositories/status'

// "Installation entfernen": forgets an installation that no longer reports, with its history and
// alerts, instead of waiting 90 days for the background jobs to do it.
export default defineEventHandler(async (event) => {
  await requireUser(event)
  const id = getRouterParam(event, 'id') ?? ''
  const repository = new InstallationRepository(useCockpit(event).db)
  const installation = /^[0-9a-f]{32}$/.test(id) ? await repository.get(id) : null
  if (installation === null) {
    throw createError({ statusCode: 404, statusMessage: 'Nicht gefunden' })
  }
  // Checked here again: the page may have been open since before the last report.
  if (!removable(installation, Math.floor(Date.now() / 1000))) {
    refuse('Diese Installation meldet sich noch und würde gleich wieder erscheinen.')
  }
  await repository.remove(id)
  return { message: 'Installation entfernt.' }
})
