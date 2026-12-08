import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { type AutoSaveState, AutoSaver } from '../../shared/lib/autoSave'

function setup(options: { enabled?: () => boolean, fail?: () => string | null } = {}) {
  const form = { name: 'Alt' }
  const sent: string[] = []
  const states: AutoSaveState[] = []
  let release: (() => void) | null = null
  let hold = false
  const saver = new AutoSaver({
    values: () => ({ ...form }),
    save: async () => {
      sent.push(form.name)
      if (hold) await new Promise<void>((resolve) => { release = resolve })
      const failure = options.fail?.() ?? null
      if (failure !== null) throw new Error(failure)
    },
    describe: e => (e as Error).message,
    changed: state => states.push(state),
    enabled: options.enabled,
    delay: 500,
  })
  return { form, sent, states, saver, holdNext: () => { hold = true }, release: () => { hold = false; release?.() } }
}

describe('AutoSaver', () => {
  beforeEach(() => { vi.useFakeTimers() })
  afterEach(() => { vi.useRealTimers() })

  it('saves once, a moment after the last change', async () => {
    const { form, sent, saver } = setup()
    for (const name of ['N', 'Ne', 'Neu']) {
      form.name = name
      saver.touch()
      await vi.advanceTimersByTimeAsync(200)
    }
    expect(sent).toEqual([])
    await vi.advanceTimersByTimeAsync(500)
    expect(sent).toEqual(['Neu'])
    expect(saver.dirty()).toBe(false)
  })

  it('does not save what is already stored', async () => {
    const { form, sent, saver } = setup()
    form.name = 'Neu'
    saver.touch()
    form.name = 'Alt'
    saver.touch()
    await vi.advanceTimersByTimeAsync(1000)
    expect(sent).toEqual([])
  })

  it('treats filling the form with a record as no change', async () => {
    const { form, sent, saver } = setup()
    form.name = 'Anderer Kunde'
    saver.reset()
    saver.touch()
    await vi.advanceTimersByTimeAsync(1000)
    expect(sent).toEqual([])
  })

  it('does nothing while disabled (a record that does not exist yet)', async () => {
    const { form, sent, saver } = setup({ enabled: () => false })
    form.name = 'Neu'
    saver.touch()
    await vi.advanceTimersByTimeAsync(1000)
    expect(sent).toEqual([])
    expect(await saver.flush()).toBe(true)
    expect(sent).toEqual([])
  })

  it('saves at once on flush', async () => {
    const { form, sent, saver } = setup()
    form.name = 'Neu'
    saver.touch()
    expect(await saver.flush()).toBe(true)
    expect(sent).toEqual(['Neu'])
    await vi.advanceTimersByTimeAsync(1000)
    expect(sent).toEqual(['Neu'])
  })

  it('keeps the reason when the server refuses and tries again on the next change', async () => {
    let failure: string | null = 'Bitte gib einen Namen an.'
    const { form, sent, states, saver } = setup({ fail: () => failure })
    form.name = ''
    saver.touch()
    expect(await saver.flush()).toBe(false)
    expect(states.at(-1)).toBe('error')
    expect(saver.dirty()).toBe(true)
    failure = null
    form.name = 'Neu'
    saver.touch()
    await vi.advanceTimersByTimeAsync(500)
    expect(sent).toEqual(['', 'Neu'])
    expect(states.at(-1)).toBe('saved')
  })

  it('saves changes made while a request runs right after it', async () => {
    const { form, sent, saver, holdNext, release } = setup()
    holdNext()
    form.name = 'Erst'
    saver.touch()
    const first = saver.flush()
    form.name = 'Dann'
    saver.touch()
    release()
    await first
    await vi.advanceTimersByTimeAsync(500)
    expect(sent).toEqual(['Erst', 'Dann'])
    expect(saver.dirty()).toBe(false)
  })

  it('runs one request at a time', async () => {
    const { form, sent, saver, holdNext, release } = setup()
    holdNext()
    form.name = 'Neu'
    saver.touch()
    const first = saver.flush()
    const second = saver.flush()
    release()
    expect(await first).toBe(true)
    expect(await second).toBe(true)
    expect(sent).toEqual(['Neu'])
  })
})
