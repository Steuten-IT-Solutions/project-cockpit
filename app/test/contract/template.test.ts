import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { phpJsonDecode } from '../../server/lib/json'
import { fromFormat2, missingField } from '../../server/lib/status/report'

// Contract between the company apps and the status receiver. The Kompanie-App-Template keeps an
// example heartbeat with every area switched on (docs/status-heartbeat.example.json, kept current by
// its own tests). The workflow .github/workflows/contract.yml downloads it from the template's
// branches into fixtures/ and runs this test daily and on every pull request that touches the receiver.
// It fails as soon as the receiver would refuse the report or drop any part of it, e.g. a new area
// key such as "work_duties" (2 Dec 2026: every heartbeat of an updated app was refused for hours).

const ORG = 'Steuten-IT-Solutions'
const dir = join(import.meta.dirname, 'fixtures')
const files = existsSync(dir) ? readdirSync(dir).filter(f => f.endsWith('.json')) : []

describe('example heartbeat of the company app', () => {
  it('was downloaded', () => {
    expect(files.length, 'run .github/workflows/contract.yml, or put the example into test/contract/fixtures/').toBeGreaterThan(0)
  })

  for (const file of files) {
    it(`is taken over completely: ${file}`, () => {
      const input = phpJsonDecode(readFileSync(join(dir, file)), 8) as Record<string, unknown>
      // The receiver's own reason for refusing it, e.g. "kompanie" (null = accepted).
      expect(missingField(input, ORG)).toBeNull()
      const report = fromFormat2(input, ORG, Number(input.sent))
      expect(report, 'the receiver refuses the report').not.toBeNull()
      // Nothing may be dropped: every part the app sends arrives in the cockpit.
      expect(report!.features).toEqual(input.features)
      expect(report!.checks).toEqual(input.checks)
      expect(report!.errors).toEqual(input.errors ?? {})
      expect(report!.details).toEqual(input.details ?? {})
      expect(report!.version).toBe(input.version)
      expect(report!.variant).toBe(input.variant)
      expect(report!.cronKind).toBe((input.cron as Record<string, unknown>).kind)
      expect(report!.testSystem).toBe(input.test === true ? 1 : 0)
      if (input.usage !== undefined) {
        const usage = input.usage as { users: number, active: Record<string, number>, areas: Record<string, number> }
        expect(report!.usage).toEqual({ users: usage.users, ...usage.active, areas: usage.areas })
      }
    })
  }
})
