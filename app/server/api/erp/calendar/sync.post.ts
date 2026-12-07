import { type SyncResult, syncSummary } from '../../../lib/calendar/sync'

// "Jetzt abgleichen": runs the calendar sync at once instead of waiting for the next job run.
export default defineEventHandler(async (event) => {
  const { pool, crypto, config } = useErp(event)
  let result: SyncResult | 'off' | null
  try {
    result = await calendarSync(pool, crypto, config).run()
  }
  catch (e) {
    refuse((e as Error).message)
  }
  if (result === null) refuse('Der Abgleich läuft gerade schon. Versuch es gleich noch einmal.')
  if (result === 'off') return { message: 'Der Abgleich ist aus und es gibt keine Blocker aufzuräumen.' }
  if (result.failed.length > 0) refuse(`${syncSummary(result)}. Nicht lesbar: ${result.failed.join('; ')}`)
  return { message: `${syncSummary(result)}.` }
})
