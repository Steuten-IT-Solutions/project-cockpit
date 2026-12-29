<?php

declare(strict_types=1);

namespace Cockpit\Tests\Unit;

use Cockpit\Invoicing\IncomingReader;
use Cockpit\Invoicing\UblReader;
use InvalidArgumentException;
use PHPUnit\Framework\TestCase;

/** Incoming e-invoices in UBL syntax; the fixture is made up. */
final class UblReaderTest extends TestCase
{
    private static function invoice(): string
    {
        return (string)file_get_contents(dirname(__DIR__) . '/fixtures/ubl-invoice.xml');
    }

    public function testReadsAnInvoice(): void
    {
        self::assertSame([
            'format' => 'ubl-xml',
            'number' => 'UBL-2026-17',
            'typeCode' => '380',
            'issueDate' => '2026-12-01',
            'dueDate' => '2026-12-15',
            'deliveryDate' => '2026-11-30',
            'currency' => 'EUR',
            'supplier' => [
                'name' => 'Muster Cloud GmbH', 'vatId' => 'DE123456789', 'taxNumber' => '143/123/45678', 'street' => 'Musterallee 1',
                'postcode' => '80331', 'city' => 'München', 'country' => 'DE', 'email' => 'rechnung@example.org',
            ],
            'iban' => 'DE89370400440532013000',
            'netCents' => 2000,
            'taxCents' => 380,
            'grossCents' => 2380,
            'dueCents' => 2380,
            'lines' => [['name' => 'Cloud-Lizenz', 'quantity' => 2.0, 'unit' => 'C62', 'netCents' => 2000, 'vatRate' => 19.0]],
            'taxes' => [['category' => 'S', 'rate' => 19.0, 'basisCents' => 2000, 'taxCents' => 380]],
        ], IncomingReader::read(self::invoice()));
    }

    public function testReadsACreditNoteAs381(): void
    {
        $xml = str_replace(
            ['ubl:Invoice', 'xsd:Invoice-2', '<cbc:DueDate>2026-12-15</cbc:DueDate>', 'InvoiceTypeCode', 'InvoiceLine', 'InvoicedQuantity', '</cbc:PaymentMeansCode>'],
            ['ubl:CreditNote', 'xsd:CreditNote-2', '', 'CreditNoteTypeCode', 'CreditNoteLine', 'CreditedQuantity', '</cbc:PaymentMeansCode><cbc:PaymentDueDate>2026-12-20</cbc:PaymentDueDate>'],
            self::invoice(),
        );
        $read = IncomingReader::read($xml);
        self::assertSame(['381', '2026-12-20', 2380, 2.0], [$read['typeCode'], $read['dueDate'], $read['grossCents'], $read['lines'][0]['quantity']]);
    }

    public function testReadsAnInvoiceInAPeppolEnvelope(): void
    {
        $inner = substr(self::invoice(), (int)strpos(self::invoice(), '<ubl:Invoice'));
        $read = IncomingReader::read('<StandardBusinessDocument xmlns="http://www.unece.org/cefact/namespaces/StandardBusinessDocumentHeader">' . $inner . '</StandardBusinessDocument>');
        self::assertSame('UBL-2026-17', $read['number']);
    }

    public function testLeavesOtherXmlAlone(): void
    {
        self::assertNull(UblReader::read(''));
        self::assertNull(UblReader::read('<Invoice/>'));
        self::assertNull(UblReader::read('<?xml version="1.0"?><!DOCTYPE x [<!ENTITY a "b">]>' . substr(self::invoice(), (int)strpos(self::invoice(), '<ubl:Invoice'))));
        $this->expectException(InvalidArgumentException::class);
        IncomingReader::read('<Invoice/>');
    }

    public function testRefusesAnInvoiceWithoutTotals(): void
    {
        $this->expectException(InvalidArgumentException::class);
        UblReader::read(str_replace('LegalMonetaryTotal', 'Other', self::invoice()));
    }
}
