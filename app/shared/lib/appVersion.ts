// When the open app asks the server whether a newer version was deployed
// (app/plugins/new-version.client.ts). Kept here as plain functions so it can be unit tested.

/** At most one question per minute, however often the app comes back to the front. */
export const MIN_CHECK_GAP_MS = 60 * 1000
/** While the app stays open and visible, it asks every five minutes. */
export const CHECK_EVERY_MS = 5 * 60 * 1000

/** True when enough time has passed since the last question (null: never asked yet). */
export function dueForCheck(lastCheck: number | null, now: number): boolean {
  return lastCheck === null || now - lastCheck >= MIN_CHECK_GAP_MS
}

/**
 * Nuxt writes the id of every build to /_nuxt/builds/latest.json. A different id than the one
 * the open app was built with means a newer version is on the server. Anything unexpected in
 * the answer (empty, not an object, no id) counts as "no news", never as an update.
 */
export function isNewerBuild(runningId: string, latest: unknown): boolean {
  if (runningId === '' || typeof latest !== 'object' || latest === null) return false
  const id = (latest as { id?: unknown }).id
  return typeof id === 'string' && id !== '' && id !== runningId
}
