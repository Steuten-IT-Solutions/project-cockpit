import type { Ref } from 'vue'

/**
 * Makes the phone's back button (or swipe) close an open window, such as the "+" drawer or the
 * search, instead of leaving the page underneath.
 *
 * How: when the window opens, an extra browser history entry with the same address is added.
 * "Back" then removes only that entry, and the window closes. Closing it another way (the X,
 * a tap outside, Escape) removes the entry again, so the history stays as before.
 *
 * Leaving from inside the window (e.g. a tile in the drawer) must go through the returned
 * `leaveTo()`: it replaces the extra entry with the new page, so "back" there returns to the
 * page the window was opened on and not to a copy of it.
 *
 * The entry keeps the router's own state (position etc.), so Vue Router treats a "back" to it
 * like a visit of the same address and draws nothing new.
 */
export function useBackCloses(open: Ref<boolean>) {
  // Whether our extra entry is currently on top of the history.
  let pushed = false
  // Set while leaveTo() closes the window, so the entry is replaced, not removed.
  let leaving = false

  function onPopState() {
    if (!pushed) return
    pushed = false
    window.removeEventListener('popstate', onPopState)
    open.value = false
  }

  watch(open, (now) => {
    if (!import.meta.client) return
    if (now && !pushed) {
      history.pushState({ ...history.state, cockpitWindow: true }, '')
      pushed = true
      window.addEventListener('popstate', onPopState)
    }
    else if (!now && pushed) {
      pushed = false
      window.removeEventListener('popstate', onPopState)
      if (!leaving) history.back()
    }
  }, { flush: 'sync' })

  onBeforeUnmount(() => {
    if (import.meta.client) window.removeEventListener('popstate', onPopState)
  })

  async function leaveTo(to: string) {
    const replace = pushed
    leaving = true
    open.value = false
    leaving = false
    await navigateTo(to, { replace })
  }

  return { leaveTo }
}
