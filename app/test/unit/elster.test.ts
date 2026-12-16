import { describe, expect, it } from 'vitest'
import { ElsterError, ElsterService, type ElsterDeps } from '../../server/lib/erp/elster'
import type { Eric } from '../../server/lib/erp/eric'

// The order of a transmission: build the XML, send it, and only for a real, successful one record
// the month as filed. Fakes stand in for the database and ERiC.

const fields = { kz46: 0, kz47: 0, kz84: 18, kz85: 342, kz83: 342 }

function service(sendOk: boolean, server = '<Elster/>') {
  const recorded: unknown[] = []
  const stored: { test: boolean, ok: boolean, vatReturnId: number | null, xml: string }[] = []
  const calls: { taxNumber?: string, xml?: string } = {}
  const deps = {
    repo: {
      settings: async () => ({ taxOffice: '5117', manufacturerId: '12345', economicId: null, certificateName: 'c.pfx', certificateUploadedAt: null, privacyConfirmed: true, privacyConfirmedAt: null }),
      certificate: async () => Buffer.from('pfx'),
      addTransmission: async (t: { test: boolean, ok: boolean, vatReturnId: number | null, xml: string }) => { stored.push(t); return 7 },
    },
    master: { settings: async () => ({ name: 'Steuten IT Solutions', ownerName: 'Christian Steuten', street: 'Musterweg 1', postcode: '47800', city: 'Krefeld', phone: null, email: null, taxNumber: '117/5001/0010' }) },
    vat: {
      year: async () => ({ months: [{ period: '2026-11', missingRates: [], fields, filed: [] }] }),
      recordFiled: async (...args: unknown[]) => { recorded.push(args); return { id: 3 } },
    },
    eric: {
      elsterTaxNumber: async (taxNumber: string) => { calls.taxNumber = taxNumber; return '5117050010010' },
      send: async (xml: string) => { calls.xml = xml; return { ok: sendOk, errors: sendOk ? [] : ['abgelehnt'], hints: [], ticket: sendOk ? 'et1' : null, pdf: null, server: sendOk ? server : '' } },
    } as unknown as Eric,
  } as unknown as ElsterDeps
  return { elster: new ElsterService(deps), recorded, stored, calls }
}

describe('ElsterService.send', () => {
  it('records a real, successful transmission as filed with its ticket', async () => {
    const { elster, recorded, stored, calls } = service(true)
    const result = await elster.send('2026-11', '123456', false, 1, '2026-12-16', '2026-12-16 19:00:00')
    expect(result).toMatchObject({ ok: true, ticket: 'et1', id: 7 })
    expect(calls.taxNumber).toBe('117/5001/0010')
    expect(calls.xml).toContain('<Steuernummer>5117050010010</Steuernummer>')
    expect(calls.xml).not.toContain('Testmerker')
    expect(recorded).toEqual([['2026-11', '2026-12-16', 'elster', 'et1', null, 1, '2026-12-16 19:00:00']])
    expect(stored[0]).toMatchObject({ test: false, ok: true, vatReturnId: 3 })
  })

  it('never records a test as filed and uses the test tax number', async () => {
    const { elster, recorded, stored, calls } = service(true)
    await elster.send('2026-11', '123456', true, 1, '2026-12-16', '2026-12-16 19:00:00')
    expect(recorded).toEqual([])
    expect(calls.taxNumber).toBeUndefined()
    expect(calls.xml).toContain('<Steuernummer>9198011310010</Steuernummer>')
    expect(calls.xml).toContain('<Testmerker>700000004</Testmerker>')
    expect(stored[0]).toMatchObject({ test: true, ok: true, vatReturnId: null })
  })

  it('stores nothing when ERiC stopped before sending (e.g. wrong PIN)', async () => {
    const { elster, recorded, stored } = service(false)
    expect(await elster.send('2026-11', '0', false, 1, '2026-12-16', '2026-12-16 19:00:00')).toMatchObject({ ok: false, id: null, errors: ['abgelehnt'] })
    expect(recorded).toEqual([])
    expect(stored).toEqual([])
  })

  it('refuses the running month and other years', async () => {
    const { elster } = service(true)
    await expect(elster.send('2026-12', '1', true, 1, '2026-12-16', 'x')).rejects.toThrow('noch nicht vorbei')
    await expect(elster.send('2025-11', '1', true, 1, '2026-12-16', 'x')).rejects.toThrow(ElsterError)
  })
})
