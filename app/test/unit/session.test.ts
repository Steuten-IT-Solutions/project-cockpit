import { describe, expect, it } from 'vitest'
import { ANONYMOUS_IDLE_SECONDS, timeouts } from '../../server/lib/session'

const options = {
  idleTimeout: 2 * 3600,
  absoluteTimeout: 12 * 3600,
  rememberIdleTimeout: 14 * 86400,
  rememberAbsoluteTimeout: 30 * 86400,
}

describe('session timeouts', () => {
  it('keeps a normal session short', () => {
    expect(timeouts(options, 1, false)).toEqual({ idle: 2 * 3600, absolute: 12 * 3600 })
  })

  it('gives a remembered session the long timeouts', () => {
    expect(timeouts(options, 1, true)).toEqual({ idle: 14 * 86400, absolute: 30 * 86400 })
  })

  it('never lets "remember" keep a session without a user alive', () => {
    // e.g. after the password step: still the short life of an anonymous session
    expect(timeouts(options, null, true)).toEqual({ idle: ANONYMOUS_IDLE_SECONDS, absolute: 12 * 3600 })
  })

  it('never makes a remembered session shorter than a normal one', () => {
    const odd = { ...options, rememberIdleTimeout: 60, rememberAbsoluteTimeout: 60 }
    expect(timeouts(odd, 1, true)).toEqual({ idle: 2 * 3600, absolute: 12 * 3600 })
  })
})
