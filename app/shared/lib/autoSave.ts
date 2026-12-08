/**
 * Automatic saving of a form: a change is saved a moment after the last keystroke, without a
 * "Speichern" button. This is the plain logic without Vue (the page side is
 * app/composables/useAutoSave.ts), so that it can be unit-tested.
 *
 * How it works, in plain words:
 * - The form's values are compared as JSON text with the values last saved. Only a real
 *   difference counts as a change; filling the form with a record (reset) does not.
 * - Every change restarts a short timer; when the timer runs out, the values are sent.
 *   So typing a word sends one request, not one per letter.
 * - Only one request runs at a time. If the form changed again while it ran, the new state
 *   is saved right after it.
 * - If the server refuses (e.g. a required field is empty), the message is kept and shown,
 *   and the next change tries again.
 */

export type AutoSaveState = 'saved' | 'pending' | 'saving' | 'error'

export interface AutoSaveOptions {
  /** The current values of the form (compared as JSON). */
  values: () => unknown
  /** Sends the values; throws if the server refuses them. */
  save: () => Promise<void>
  /** Turns the error into the text shown to the user. */
  describe: (error: unknown) => string
  /** Called on every change of state or error, so that the page can show it. */
  changed: (state: AutoSaveState, error: string | null) => void
  /** False while there is nothing to save to (e.g. a record that does not exist yet). */
  enabled?: () => boolean
  /** Milliseconds to wait after the last change before saving. */
  delay?: number
}

export class AutoSaver {
  private saved: string
  private timer: ReturnType<typeof setTimeout> | undefined
  private running: Promise<boolean> | null = null
  private state: AutoSaveState = 'saved'
  private error: string | null = null

  constructor(private readonly options: AutoSaveOptions) {
    this.saved = this.current()
  }

  private current(): string {
    return JSON.stringify(this.options.values())
  }

  private enabled(): boolean {
    return this.options.enabled?.() ?? true
  }

  private set(state: AutoSaveState, error: string | null = this.error) {
    this.state = state
    this.error = error
    this.options.changed(state, error)
  }

  private stop() {
    if (this.timer !== undefined) clearTimeout(this.timer)
    this.timer = undefined
  }

  private schedule() {
    this.stop()
    this.timer = setTimeout(() => {
      this.timer = undefined
      void this.flush()
    }, this.options.delay ?? 800)
  }

  /** The form now shows the stored record (just loaded or switched to another one): nothing to save. */
  reset() {
    this.stop()
    this.saved = this.current()
    this.set('saved', null)
  }

  /** Whether the form holds changes that are not saved yet. */
  dirty(): boolean {
    return this.enabled() && this.current() !== this.saved
  }

  /** Whether a request is running or a change is waiting for its timer. */
  busy(): boolean {
    return this.running !== null || this.timer !== undefined
  }

  /** To be called whenever the form's values may have changed. */
  touch() {
    if (!this.enabled()) return
    if (this.current() === this.saved) {
      // Changed back to what is stored (e.g. a letter typed and deleted again).
      if (this.running === null) {
        this.stop()
        this.set('saved', null)
      }
      return
    }
    if (this.running === null) this.set('pending')
    this.schedule()
  }

  /**
   * Saves now instead of waiting for the timer (leaving the page, pressing Enter, before a
   * preview). Resolves with true when everything is saved, false if the server refused.
   */
  async flush(): Promise<boolean> {
    this.stop()
    if (this.running !== null) await this.running
    if (!this.dirty()) return true
    const snapshot = this.current()
    this.set('saving')
    this.running = this.options.save().then(
      () => {
        this.saved = snapshot
        return true
      },
      (e: unknown) => {
        this.set('error', this.options.describe(e))
        return false
      },
    )
    const ok = await this.running
    this.running = null
    if (!ok) return false
    if (this.current() !== this.saved && this.enabled()) {
      // Typed on while the request ran: save that as well.
      this.set('pending', null)
      this.schedule()
    }
    else {
      this.set('saved', null)
    }
    return true
  }

  /** Stops the timer, e.g. when the page is closed. */
  dispose() {
    this.stop()
  }
}
