import { describe, expect, it } from 'vitest'
import { capturedDate, offlineMessage, offlineReceipt, OFFLINE_SENDER } from '../../server/lib/erp/offline'

// Receipts captured on the phone without a network (public/offline.html), as the server takes them.

const NOW = new Date('2026-11-29T20:00:00Z')
const JPEG = Buffer.from([0xFF, 0xD8, 0xFF, 0xE0, 0, 0x10])
const PDF = Buffer.from('%PDF-1.7\n')

describe('offline receipts', () => {
  it('keeps a photo with its note and the time it was captured', () => {
    const r = offlineReceipt({ name: 'beleg-2026-11-29-1930.jpg', data: JPEG, note: '  Tanken\n Shell ', capturedAt: '2026-11-29T19:30:00.000Z' }, NOW)
    if (typeof r === 'string') throw new Error(r)
    expect(r.file).toMatchObject({ name: 'beleg-2026-11-29-1930.jpg', type: 'image/jpeg', sender: OFFLINE_SENDER, subject: 'Tanken Shell' })
    expect(r.file.date?.toISOString()).toBe('2026-11-29T19:30:00.000Z')
    expect(r.mail).toMatchObject({ messageId: null, sender: OFFLINE_SENDER, subject: 'Tanken Shell' })
  })

  it('recognizes the file by its bytes and names it if the name is missing', () => {
    const r = offlineReceipt({ name: '', data: PDF, note: undefined, capturedAt: undefined }, NOW)
    if (typeof r === 'string') throw new Error(r)
    expect(r.file).toMatchObject({ name: 'beleg-offline.pdf', type: 'application/pdf', subject: null, date: null })
    expect(offlineReceipt({ name: 'x\r\ny.jpg', data: JPEG, note: '', capturedAt: '' }, NOW)).toMatchObject({ file: { name: 'x  y.jpg' } })
  })

  it('refuses empty, too large and other files', () => {
    expect(offlineReceipt({ name: 'a.jpg', data: Buffer.alloc(0), note: '', capturedAt: '' }, NOW)).toBe('Die Datei ist leer.')
    expect(offlineReceipt({ name: 'a.jpg', data: Buffer.concat([JPEG, Buffer.alloc(7_500_000)]), note: '', capturedAt: '' }, NOW)).toContain('7,5 MB')
    expect(offlineReceipt({ name: 'a.jpg', data: Buffer.from('GIF89a'), note: '', capturedAt: '' }, NOW)).toContain('Foto')
    // E-invoice XML belongs into the normal upload, not into the photo capture.
    expect(offlineReceipt({ name: 'a.xml', data: Buffer.from('<?xml version="1.0"?><x/>'), note: '', capturedAt: '' }, NOW)).toContain('Foto')
  })

  it('shortens long notes', () => {
    const r = offlineReceipt({ name: 'a.jpg', data: JPEG, note: 'x'.repeat(500), capturedAt: '' }, NOW)
    expect(typeof r !== 'string' && r.file.subject?.length).toBe(200)
  })

  it('believes the phone\'s time only within limits', () => {
    expect(capturedDate('2026-11-29T21:00:00+01:00', NOW)?.toISOString()).toBe('2026-11-29T20:00:00.000Z')
    expect(capturedDate('2026-12-01T20:00:00Z', NOW)).toBeNull()
    expect(capturedDate('2024-01-01T00:00:00Z', NOW)).toBeNull()
    expect(capturedDate('gestern', NOW)).toBeNull()
    expect(capturedDate('2026-11-31T25:00:00Z', NOW)).toBeNull()
    expect(capturedDate(undefined, NOW)).toBeNull()
  })

  it('tells the phone what happened', () => {
    expect(offlineMessage('new')).toContain('Eingangsrechnungen')
    expect(offlineMessage('known')).toContain('schon da')
  })
})
