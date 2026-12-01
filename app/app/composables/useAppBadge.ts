import type { Ref } from 'vue'
import type { Badges } from './useBadges'

// The number on the icon of the installed app (Badging API): how many things are still to do.
//
// Browsers decide whether and how it shows: Chrome and Edge show the number on the installed
// app's icon in the Windows taskbar and the macOS dock, Safari on iPhone/iPad on the home screen
// icon (only after notifications were allowed). Android launchers show at most a dot, and only
// next to a notification, so there the list on the start page is the place to look. In a normal
// browser tab nothing shows. Browsers without the API simply skip it.
//
// While the app is open the number follows the counters of the layout (fetched on every page
// change). When the app comes back to the front, and every 5 minutes while it is in front, the
// counters are fetched again as a "poll", which does not count as activity, so an open app does
// not keep the session from timing out.

/** setAppBadge/clearAppBadge are missing from older TypeScript DOM types, hence this narrow shape. */
interface BadgeNavigator {
  setAppBadge?: (count?: number) => Promise<void>
  clearAppBadge?: () => Promise<void>
}

const POLL_MS = 5 * 60 * 1000

export function setAppBadge(count: number): void {
  const nav = navigator as Navigator & BadgeNavigator
  if (nav.setAppBadge === undefined || nav.clearAppBadge === undefined) return
  // Fails e.g. when the page is not allowed to set a badge; the number is only a hint.
  const done = count > 0 ? nav.setAppBadge(count) : nav.clearAppBadge()
  done.catch(() => {})
}

export function useAppBadge(badges: Ref<Badges>, loggedIn: () => boolean): void {
  if (import.meta.server) return

  watch(() => (loggedIn() ? badges.value.total : 0), count => setAppBadge(count), { immediate: true })

  async function poll() {
    if (!loggedIn() || document.visibilityState !== 'visible') return
    try {
      badges.value = await $fetch<Badges>('/api/badges', { headers: { 'x-cockpit-poll': '1' } })
    }
    catch {
      // Offline or logged out meanwhile: keep the last number until the next page change.
    }
  }

  let timer: ReturnType<typeof setInterval> | undefined
  onMounted(() => {
    document.addEventListener('visibilitychange', poll)
    timer = setInterval(poll, POLL_MS)
  })
  onBeforeUnmount(() => {
    document.removeEventListener('visibilitychange', poll)
    clearInterval(timer)
  })
}
