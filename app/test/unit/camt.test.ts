import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { deflateRawSync } from 'node:zlib'
import { describe, expect, it } from 'vitest'
import { amountCents, CamtError, readCamt } from '../../server/lib/erp/camt'
import { isZip, unzip, ZipError } from '../../server/lib/erp/unzip'
import { crc32, zip } from '../../server/lib/erp/zip'

const fixture = (name: string) => readFileSync(join(import.meta.dirname, 'fixtures', name), 'utf8')

describe('amountCents', () => {
  it('reads amounts without floating point', () => {
    expect(amountCents('23.80')).toBe(2380)
    expect(amountCents('150')).toBe(15000)
    expect(amountCents('12.5')).toBe(1250)
    expect(amountCents('0.07')).toBe(7)
    expect(amountCents('1.234')).toBeNull()
    expect(amountCents('-5.00')).toBeNull()
    expect(amountCents(null)).toBeNull()
  })
})

describe('readCamt', () => {
  it('reads a camt.053.001.02 day statement', () => {
    const [s] = readCamt(fixture('camt053-v02.xml'))
    expect(s!.format).toBe('camt.053')
    expect(s!.accountIban).toBe('DE02120300000000202051')
    expect(s!.fromDate).toBe('2026-12-01')
    expect(s!.toDate).toBe('2026-12-02')
    // The pending entry is left out; the batch of 30 € becomes its two transactions.
    expect(s!.bookings.map(b => b.amountCents)).toEqual([-2380, 15000, -1000, -2000])
    const debit = s!.bookings[0]!
    expect(debit).toMatchObject({
      bookingDate: '2026-12-01', valueDate: '2026-12-01', currency: 'EUR', counterpartyName: 'Hosting & Mehr GmbH',
      counterpartyIban: 'DE89370400440532013000', creditorId: 'DE98ZZZ09999999999', mandateId: 'MANDAT-42', endToEndId: 'RE-2026-4711',
      bookingText: 'SEPA-BASISLASTSCHRIFT', purpose: 'Rechnung RE-2026-4711 Kundennr. 0815 Münster',
    })
    const credit = s!.bookings[1]!
    expect(credit).toMatchObject({ counterpartyName: 'Marinekompanie', counterpartyIban: 'DE44500105175407324931', endToEndId: null, purpose: 'R-2026-0001' })
    expect(s!.bookings[2]!.counterpartyName).toBe('A')
  })

  it('reads a camt.052.001.08 report with deeper status and party', () => {
    const [s] = readCamt(fixture('camt052-v08.xml'))
    expect(s!.format).toBe('camt.052')
    expect(s!.bookings).toHaveLength(1)
    expect(s!.bookings[0]).toMatchObject({ bookingDate: '2026-12-05', amountCents: -1250, counterpartyName: 'Anthropic, PBC', purpose: 'RF18539007547034' })
  })

  it('gives the same booking the same key in another file, and equal bookings different keys', () => {
    const xml = fixture('camt053-v02.xml')
    const a = readCamt(xml)[0]!.bookings
    const b = readCamt(xml.replace('<Id>STMT-1</Id>', '<Id>STMT-2</Id>'))[0]!.bookings
    expect(b.map(x => x.key)).toEqual(a.map(x => x.key))
    const twice = xml.replace(/(<Ntry>[\s\S]*?<\/Ntry>)/, '$1$1')
    const keys = readCamt(twice)[0]!.bookings.map(x => x.key)
    expect(new Set(keys).size).toBe(keys.length)
    expect(keys[0]).toBe(a[0]!.key)
  })

  it('refuses other files and does not expand entities', () => {
    expect(() => readCamt('<Document><Other/></Document>')).toThrow(CamtError)
    expect(() => readCamt('not xml at all <')).toThrow(CamtError)
    const bomb = `<?xml version="1.0"?><!DOCTYPE d [<!ENTITY a "aaaaaaaaaa"><!ENTITY b "&a;&a;&a;&a;&a;&a;&a;&a;&a;&a;">]>
      <Document><BkToCstmrStmt><Stmt><Ntry><Amt Ccy="EUR">1.00</Amt><CdtDbtInd>DBIT</CdtDbtInd><BookgDt><Dt>2026-12-01</Dt></BookgDt>
      <NtryDtls><TxDtls><RmtInf><Ustrd>&b;</Ustrd></RmtInf></TxDtls></NtryDtls></Ntry></Stmt></BkToCstmrStmt></Document>`
    const purpose = readCamt(bomb)[0]!.bookings[0]!.purpose
    expect(purpose).toBe('&b;')
  })
})

describe('unzip', () => {
  it('reads stored and deflated files', () => {
    const stored = zip([{ name: 'a.xml', content: Buffer.from('<a/>') }, { name: 'dir/b.xml', content: Buffer.from('<b/>') }])
    expect(isZip(stored)).toBe(true)
    expect(unzip(stored).map(f => [f.name, f.content.toString()])).toEqual([['a.xml', '<a/>'], ['dir/b.xml', '<b/>']])
    expect(unzip(deflated('c.xml', Buffer.from('<c>'.padEnd(5000, 'x'))))[0]!.content.length).toBe(5000)
  })

  it('refuses broken archives and too large contents', () => {
    expect(() => unzip(Buffer.from('PK\u0003\u0004 broken'))).toThrow(ZipError)
    expect(() => unzip(deflated('big.xml', Buffer.alloc(100_000)), 50_000)).toThrow(ZipError)
    // A directory that understates the size cannot unpack more than it announced.
    const lying = deflated('c.xml', Buffer.alloc(10_000))
    lying.writeUInt32LE(100, lying.length - 22 - 46 - 5 + 24)
    expect(() => unzip(lying)).toThrow(ZipError)
  })
})

/** A ZIP with one deflated file, written by hand (the export's writer only stores). */
function deflated(name: string, content: Buffer): Buffer {
  const data = deflateRawSync(content)
  const nameBytes = Buffer.from(name)
  const local = Buffer.alloc(30)
  local.writeUInt32LE(0x04034B50, 0)
  local.writeUInt16LE(20, 4)
  local.writeUInt16LE(8, 8)
  local.writeUInt32LE(crc32(content), 14)
  local.writeUInt32LE(data.length, 18)
  local.writeUInt32LE(content.length, 22)
  local.writeUInt16LE(nameBytes.length, 26)
  const central = Buffer.alloc(46)
  central.writeUInt32LE(0x02014B50, 0)
  central.writeUInt16LE(20, 4)
  central.writeUInt16LE(20, 6)
  central.writeUInt16LE(8, 10)
  central.writeUInt32LE(crc32(content), 16)
  central.writeUInt32LE(data.length, 20)
  central.writeUInt32LE(content.length, 24)
  central.writeUInt16LE(nameBytes.length, 28)
  central.writeUInt32LE(0, 42)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054B50, 0)
  end.writeUInt16LE(1, 8)
  end.writeUInt16LE(1, 10)
  end.writeUInt32LE(46 + nameBytes.length, 12)
  end.writeUInt32LE(30 + nameBytes.length + data.length, 16)
  return Buffer.concat([local, nameBytes, data, central, nameBytes, end])
}
