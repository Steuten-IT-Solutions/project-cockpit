import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { bugReportText } from '../../shared/lib/bugReports'
import { fromPayload, strictBase64 } from '../../server/lib/reports/bugReport'
import { imageSize } from '../../server/lib/reports/image'

// Bug reports: validation compared with output of the PHP cockpit (fixtures/bug-report.json was
// written by src/Reports/BugReport.php).

interface PhpResult {
  installation: string
  kompanie: string
  sent: number
  nonce: string
  key: string | null
  report_id: string
  fields: Record<string, unknown>
  screenshot: string | null
  screenshot_type: string | null
}
const fixture = JSON.parse(readFileSync(join(import.meta.dirname, 'fixtures/bug-report.json'), 'utf8')) as {
  payloads: { name: string, input: unknown, result: PhpResult | null }[]
}
const NOW = 1792368000
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAQAAAADCAIAAAA7ljmRAAAACXBIWXMAAA7EAAAOxAGVKw4bAAAADElEQVQImWNgIAoAAAAnAAGfWjwcAAAAAElFTkSuQmCC'

describe('bug report text', () => {
  it('leaves the name out of the copied text', () => {
    const text = bugReportText({
      id: 1, kompanie: 'Org/a', receivedAt: '', doneAt: null, hasScreenshot: true, description: 'Knopf kaputt', expected: '', page: '#/termine',
      version: '1.4.0', variant: 'standalone', userAgent: '', role: 'Mitglied', name: 'Max Muster', lastError: 'Fehler 500',
    })
    expect(text).toBe('Beschreibung: Knopf kaputt\nSeite: #/termine\nApp-Version: 1.4.0 (standalone)\nRolle: Mitglied\nLetzte Fehlermeldung: Fehler 500')
  })
})

describe('bug report validation', () => {
  for (const c of fixture.payloads) {
    it(`agrees with PHP: ${c.name}`, () => {
      const result = fromPayload(c.input, 'Steuten-IT-Solutions', NOW)
      if (c.result === null) {
        expect(result).toBeNull()
        return
      }
      expect(result).not.toBeNull()
      expect({
        installation: result!.installation, kompanie: result!.kompanie, sent: result!.sent, nonce: result!.nonce, key: result!.key,
        report_id: result!.reportId, fields: result!.fields, screenshot: result!.screenshot?.toString('base64') ?? null, screenshot_type: result!.screenshotType,
      }).toEqual(c.result)
    })
  }

  it('rejects text PHP cannot decode', () => {
    const input = (fixture.payloads[0]!.input as { report: Record<string, unknown> })
    expect(fromPayload({ ...(input as object), report: { ...input.report, description: 'a\uD800b' } }, 'Steuten-IT-Solutions', NOW)).toBeNull()
  })

  it('decodes base64 strictly like PHP', () => {
    expect(strictBase64('aGVs bG8=')?.toString()).toBe('hello')
    expect(strictBase64('aGVsbG8')?.toString()).toBe('hello')
    expect(strictBase64('aGV=sbG8')).toBeNull()
    expect(strictBase64('aGVsbG8*')).toBeNull()
  })

  it('reads image sizes like getimagesizefromstring()', () => {
    // Written by PHP's GD; sizes as getimagesizefromstring() reported them.
    const images: [string, string, number, number][] = [
      [PNG, 'image/png', 4, 3],
      ['/9j/4AAQSkZJRgABAQEAYABgAAD//gA+Q1JFQVRPUjogZ2QtanBlZyB2MS4wICh1c2luZyBJSkcgSlBFRyB2ODApLCBkZWZhdWx0IHF1YWxpdHkK/9sAQwAIBgYHBgUIBwcHCQkICgwUDQwLCwwZEhMPFB0aHx4dGhwcICQuJyAiLCMcHCg3KSwwMTQ0NB8nOT04MjwuMzQy/9sAQwEJCQkMCwwYDQ0YMiEcITIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIy/8AAEQgABwAFAwEiAAIRAQMRAf/EAB8AAAEFAQEBAQEBAAAAAAAAAAABAgMEBQYHCAkKC//EALUQAAIBAwMCBAMFBQQEAAABfQECAwAEEQUSITFBBhNRYQcicRQygZGhCCNCscEVUtHwJDNicoIJChYXGBkaJSYnKCkqNDU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6g4SFhoeIiYqSk5SVlpeYmZqio6Slpqeoqaqys7S1tre4ubrCw8TFxsfIycrS09TV1tfY2drh4uPk5ebn6Onq8fLz9PX29/j5+v/EAB8BAAMBAQEBAQEBAQEAAAAAAAABAgMEBQYHCAkKC//EALURAAIBAgQEAwQHBQQEAAECdwABAgMRBAUhMQYSQVEHYXETIjKBCBRCkaGxwQkjM1LwFWJy0QoWJDThJfEXGBkaJicoKSo1Njc4OTpDREVGR0hJSlNUVVZXWFlaY2RlZmdoaWpzdHV2d3h5eoKDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uLj5OXm5+jp6vLz9PX29/j5+v/aAAwDAQACEQMRAD8A+f6KKKAP/9k=', 'image/jpeg', 5, 7],
      ['UklGRiQAAABXRUJQVlA4IBgAAAAwAQCdASoJAAYAAUAmJaQAA3AA/v02aAA=', 'image/webp', 9, 6],
      ['UklGRhoAAABXRUJQVlA4TA4AAAAvCgADAAcQEf0PRET/Aw==', 'image/webp', 11, 13],
    ]
    for (const [data, mime, width, height] of images) {
      expect(imageSize(Buffer.from(data, 'base64'))).toEqual({ mime, width, height })
    }
    expect(imageSize(Buffer.from('kein Bild'))).toBeNull()
  })
})
