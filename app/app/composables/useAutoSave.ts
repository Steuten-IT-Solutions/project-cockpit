import { type AutoSaveState, AutoSaver } from '#shared/lib/autoSave'

interface Options {
  /** The values to save, e.g. () => ({ ...form }). */
  values: () => unknown
  /** Sends them (PUT); throws if the server refuses. */
  save: () => Promise<void>
  /** False for a record that does not exist yet: that one keeps its "Anlegen" button. */
  enabled?: () => boolean
  /** Runs after a successful save, e.g. to reload the list or the page title. */
  saved?: () => unknown
  delay?: number
}

/**
 * Saves a form by itself shortly after each change (see shared/lib/autoSave.ts for how).
 * Also saves before leaving the page, when the app goes to the background (phone) and asks
 * before closing the tab while something is still unsaved.
 *
 * The page must call reset() right after it fills the form with a record, so that filling
 * does not count as a change. It should not refill the form after a save: the form already
 * shows what was saved, and refilling would overwrite what was typed in the meantime.
 */
export function useAutoSave(options: Options) {
  const state = ref<AutoSaveState>('saved')
  const error = ref<string | null>(null)
  // The time of the last successful save in this visit, shown as "Gespeichert um 18:42".
  const savedAt = ref<Date | null>(null)

  const saver = new AutoSaver({
    values: options.values,
    enabled: options.enabled,
    delay: options.delay,
    describe: errorMessage,
    save: async () => {
      await options.save()
      savedAt.value = new Date()
      // Reloading is a bonus; if it fails, the save itself still worked.
      try {
        await options.saved?.()
      }
      catch { /* the page shows the older data until the next reload */ }
    },
    changed: (s, e) => {
      state.value = s
      error.value = e
    },
  })

  // Deep watch through JSON: any change of any field (also in lists such as positions).
  watch(() => JSON.stringify(options.values()), () => saver.touch())

  async function leave(): Promise<boolean> {
    if (!saver.dirty() && !saver.busy()) return true
    if (await saver.flush()) return true
    return window.confirm(`Deine letzte Änderung ist nicht gespeichert:\n${error.value ?? ''}\n\nTrotzdem weiter?`)
  }
  onBeforeRouteLeave(leave)
  // Same page, other address (e.g. another customer from the search, another settings tab).
  onBeforeRouteUpdate(leave)

  function beforeUnload(event: BeforeUnloadEvent) {
    if (!saver.dirty() && !saver.busy()) return
    void saver.flush()
    // Makes the browser ask "Seite verlassen?" in case the request does not finish in time.
    event.preventDefault()
  }
  // A phone app is often not closed but sent to the background: save right then.
  function hidden() {
    if (document.visibilityState === 'hidden') void saver.flush()
  }
  onMounted(() => {
    window.addEventListener('beforeunload', beforeUnload)
    document.addEventListener('visibilitychange', hidden)
  })
  onBeforeUnmount(() => {
    window.removeEventListener('beforeunload', beforeUnload)
    document.removeEventListener('visibilitychange', hidden)
    saver.dispose()
  })

  return {
    state,
    error,
    savedAt,
    /** Saves now; true when everything is saved. */
    flush: () => saver.flush(),
    /**
     * Call right after filling the form with the stored record. Done again after Vue's next
     * update, because filling can set off watchers that adjust other fields (e.g. choosing
     * the customer proposes its project): that is still the record as loaded, not a change.
     */
    reset: () => {
      saver.reset()
      void nextTick(() => saver.reset())
    },
  }
}

export type AutoSave = ReturnType<typeof useAutoSave>
