import { describe, expect, it } from 'vitest'
import { dueForCheck, isNewerBuild, MIN_CHECK_GAP_MS } from '../../shared/lib/appVersion'

describe('isNewerBuild', () => {
  it('sees a different build id as a new version', () => {
    expect(isNewerBuild('abc', { id: 'def', timestamp: 1 })).toBe(true)
  })

  it('sees the same build id as no news', () => {
    expect(isNewerBuild('abc', { id: 'abc' })).toBe(false)
  })

  it('never reports an update for odd answers', () => {
    for (const answer of [null, undefined, 'abc', 42, {}, { id: '' }, { id: 7 }]) {
      expect(isNewerBuild('abc', answer)).toBe(false)
    }
  })

  it('never reports an update without its own build id', () => {
    expect(isNewerBuild('', { id: 'def' })).toBe(false)
  })
})

describe('dueForCheck', () => {
  it('asks the first time', () => {
    expect(dueForCheck(null, 1000)).toBe(true)
  })

  it('waits at least a minute between questions', () => {
    expect(dueForCheck(1000, 1000 + MIN_CHECK_GAP_MS - 1)).toBe(false)
    expect(dueForCheck(1000, 1000 + MIN_CHECK_GAP_MS)).toBe(true)
  })
})
