<?php

declare(strict_types=1);

namespace Cockpit\Invoicing;

use DateTimeImmutable;

/**
 * Fictitious invoices covering the cases the cockpit supports. Used by the tests and
 * by bin/einvoice-samples.php, whose output CI validates with Mustang.
 */
final class Samples
{
    /**
     * @return array<string, Invoice>
     */
    public static function all(): array
    {
        $seller = new Party(
            'Muster IT', 'Musterstraße 1', '12345', 'Musterstadt', 'DE',
            taxNumber: '123/456/78901', email: 'rechnung@example.org', phone: '+49 123 456789', contactName: 'Max Muster',
            id: '123/456/78901', ownerName: 'Max Muster',
        );
        $buyer = new Party('Kompanie Beispiel GmbH', 'Hauptstraße 2', '54321', 'Beispielstadt', email: 'buchhaltung@example.com', contactName: 'Erika Beispiel');
        $iban = 'DE89 3704 0044 0532 0130 00';
        $issued = new DateTimeImmutable('2026-11-20');
        $delivered = new DateTimeImmutable('2026-11-15');
        $due = new DateTimeImmutable('2026-12-04');

        $smallBusinessLines = [
            new InvoiceLine('Kompanie-App, Kauf und Einrichtung', 1000, 'LS', 49900, description: 'Einrichtung der App für die Kompanie inkl. Domain-Anbindung'),
            new InvoiceLine('Schulung der Administratoren', 1500, 'HUR', 8000),
        ];

        $negative = static fn (InvoiceLine $l): InvoiceLine => new InvoiceLine($l->name, -$l->quantityMilli, $l->unit, $l->unitPriceCents, $l->vatRate, $l->description, $l->discountBp, $l->periodFrom, $l->periodTo, $l->discountReason);

        return [
            'kleinunternehmer' => new Invoice('R-2026-0001', $issued, $delivered, $due, $seller, $buyer, $smallBusinessLines, true, $iban),
            'kleinunternehmer-storno' => new Invoice(
                'R-2026-0002', $issued, $delivered, $issued, $seller, $buyer, array_map($negative, $smallBusinessLines), true, $iban,
                type: Invoice::TYPE_CORRECTION, precedingNumber: 'R-2026-0001',
                note: 'Stornierung der Rechnung R-2026-0001 vom 20.11.2026.',
            ),
            'regelbesteuert' => new Invoice(
                'R-2027-0001', $issued, $delivered, $due,
                new Party('Muster IT', 'Musterstraße 1', '12345', 'Musterstadt', 'DE', taxNumber: '123/456/78901', vatId: 'DE123456789'),
                $buyer,
                [
                    new InvoiceLine('Kompanie-App, Kauf und Einrichtung', 1000, 'LS', 49900, 19),
                    new InvoiceLine('Fachbuch', 2000, 'C62', 2490, 7, discountBp: 1000, discountReason: 'Treuerabatt'),
                    new InvoiceLine('Schulung (steuerfrei)', 1000, 'HUR', 8000, 0),
                ],
                false, $iban, bic: 'COBADEFFXXX', exemptionReason: 'Steuerfreie Leistung (Beispieltext für den Test).',
            ),
            // A partial correction with VAT and a discount: every amount is negative.
            'korrektur' => new Invoice(
                'R-2027-0002', $issued, $delivered, $issued,
                new Party('Muster IT', 'Musterstraße 1', '12345', 'Musterstadt', 'DE', taxNumber: '123/456/78901', vatId: 'DE123456789'),
                $buyer,
                [
                    new InvoiceLine('Beratung', -83, 'HUR', 16000, 19),
                    new InvoiceLine('Fachbuch', -1000, 'C62', 2490, 7, discountBp: 1000, discountReason: 'Treuerabatt'),
                ],
                false, $iban, type: Invoice::TYPE_CORRECTION, precedingNumber: 'R-2027-0001',
            ),
            // A maintenance year billed in advance and given free of charge: the period is on
            // the line (and as invoice period), there is no delivery date and nothing to pay.
            'wartung-kostenlos' => new Invoice(
                'R-2026-0003', $issued, new DateTimeImmutable('2027-11-30'), $due, $seller, $buyer,
                [new InvoiceLine('Wartung Kompanie-App jährlich', 1000, 'LS', 10000, discountBp: 10000,
                    periodFrom: new DateTimeImmutable('2026-12-01'), periodTo: new DateTimeImmutable('2027-11-30'))],
                true, $iban,
            ),
            // Skonto: 2 % within 7 days, written as "#SKONTO#…" into the payment terms.
            'skonto' => new Invoice(
                'R-2026-0005', $issued, $delivered, $due, $seller, $buyer, $smallBusinessLines, true, $iban,
                skontoBp: 200, skontoDays: 7,
            ),
            // Lines with different service periods: no common invoice period.
            'zeitraeume' => new Invoice(
                'R-2026-0004', $issued, new DateTimeImmutable('2027-11-30'), $due, $seller, $buyer,
                [
                    new InvoiceLine('Wartung Kompanie-App jährlich', 1000, 'LS', 10000,
                        periodFrom: new DateTimeImmutable('2026-12-01'), periodTo: new DateTimeImmutable('2027-11-30')),
                    new InvoiceLine('Hosting monatlich', 1000, 'MON', 1500,
                        periodFrom: new DateTimeImmutable('2026-12-01'), periodTo: new DateTimeImmutable('2026-12-31')),
                ],
                true, $iban,
            ),
            // Work on a single day, as billed from the time tracking: the period starts and ends on it.
            'einzelner-tag' => new Invoice(
                'R-2026-0006', $issued, $delivered, $due, $seller, $buyer,
                [new InvoiceLine('IT-Support', 1250, 'HUR', 16000, description: 'Einrichtung Drucker', periodFrom: $delivered, periodTo: $delivered)],
                true, $iban,
            ),
        ];
    }
}
