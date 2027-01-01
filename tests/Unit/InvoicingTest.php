<?php

declare(strict_types=1);

namespace Cockpit\Tests\Unit;

use Cockpit\Invoicing\HybridInvoice;
use Cockpit\Invoicing\Invoice;
use Cockpit\Invoicing\InvoiceLine;
use Cockpit\Invoicing\Party;
use Cockpit\Invoicing\Samples;
use Cockpit\Invoicing\Texts;
use Cockpit\Invoicing\ZugferdXml;
use DateTimeImmutable;
use DOMDocument;
use DOMXPath;
use horstoeko\zugferd\ZugferdDocumentReader;
use horstoeko\zugferd\ZugferdXsdValidator;
use InvalidArgumentException;
use PHPUnit\Framework\TestCase;
use Smalot\PdfParser\Parser;

final class InvoicingTest extends TestCase
{
    public function testComputesLineAndTotalAmountsInCents(): void
    {
        $line = new InvoiceLine('Schulung', 1500, 'HUR', 8000);
        self::assertSame(12000, $line->netCents());
        self::assertSame(500, (new InvoiceLine('x', 1500, 'C62', 333))->netCents(), '1.5 × 3.33 € = 4.995 € rounds half up to 5.00 €.');
        $discounted = new InvoiceLine('Fachbuch', 2000, 'C62', 2490, 7, discountBp: 1000);
        self::assertSame(4980, $discounted->amountBeforeDiscountCents());
        self::assertSame(498, $discounted->discountCents());
        self::assertSame(4482, $discounted->netCents(), '10 % off 49.80 € is 44.82 €.');
        self::assertSame(1, (new InvoiceLine('x', 1000, 'C62', 5, discountBp: 1250))->discountCents(), '12.5 % of 5 cents = 0.625 rounds half up to 1 cent.');

        $invoice = Samples::all()['regelbesteuert'];
        self::assertSame(62382, $invoice->netTotal());
        self::assertSame([
            ['category' => 'S', 'rate' => 19, 'basis' => 49900, 'tax' => 9481],
            ['category' => 'S', 'rate' => 7, 'basis' => 4482, 'tax' => 314],
            ['category' => 'E', 'rate' => 0, 'basis' => 8000, 'tax' => 0],
        ], $invoice->vatBreakdown());
        self::assertSame(72177, $invoice->grossTotal());
    }

    public function testSmallBusinessInvoiceCarriesNoVat(): void
    {
        $invoice = Samples::all()['kleinunternehmer'];
        self::assertSame(0, $invoice->taxTotal());
        self::assertSame($invoice->netTotal(), $invoice->grossTotal());

        $xpath = self::xpath(ZugferdXml::xml($invoice));
        self::assertSame('E', $xpath->evaluate('string(//ram:ApplicableHeaderTradeSettlement/ram:ApplicableTradeTax/ram:CategoryCode)'));
        self::assertSame(Invoice::SMALL_BUSINESS_NOTE, $xpath->evaluate('string(//ram:ApplicableHeaderTradeSettlement/ram:ApplicableTradeTax/ram:ExemptionReason)'));
        self::assertSame('0.00', $xpath->evaluate('string(//ram:SpecifiedTradeSettlementHeaderMonetarySummation/ram:TaxTotalAmount)'));
        self::assertSame('619.00', $xpath->evaluate('string(//ram:SpecifiedTradeSettlementHeaderMonetarySummation/ram:DuePayableAmount)'));
        self::assertSame('123/456/78901', $xpath->evaluate("string(//ram:SellerTradeParty/ram:SpecifiedTaxRegistration/ram:ID[@schemeID='FC'])"));
        // BR-CO-26: without a VAT id the seller identifier (BT-29) must be present.
        self::assertSame('123/456/78901', $xpath->evaluate('string(//ram:SellerTradeParty/ram:ID)'));
    }

    public function testNamesTheBuyersContactPerson(): void
    {
        $xpath = self::xpath(ZugferdXml::xml(Samples::all()['kleinunternehmer']));
        self::assertSame('Erika Beispiel', $xpath->evaluate('string(//ram:BuyerTradeParty/ram:DefinedTradeContact/ram:PersonName)'));
    }

    public function testNamesTheOwnerAsTheSellersLegalName(): void
    {
        // A sole proprietorship: the owner is the legal name (BT-27), the business name the trading name (BT-28).
        $xpath = self::xpath(ZugferdXml::xml(Samples::all()['kleinunternehmer']));
        self::assertSame('Max Muster', $xpath->evaluate('string(//ram:SellerTradeParty/ram:Name)'));
        self::assertSame('Muster IT', $xpath->evaluate('string(//ram:SellerTradeParty/ram:SpecifiedLegalOrganization/ram:TradingBusinessName)'));
    }

    public function testKeepsTheSellersNameWithoutASeparateOwner(): void
    {
        $sample = Samples::all()['kleinunternehmer'];
        foreach ([null, 'Muster IT'] as $owner) {
            $s = $sample->seller;
            $seller = new Party($s->name, $s->street, $s->postcode, $s->city, $s->country, $s->taxNumber, $s->vatId, $s->email, $s->phone, $s->contactName, $s->id, ownerName: $owner);
            $invoice = new Invoice($sample->number, $sample->issueDate, $sample->deliveryDate, $sample->dueDate, $seller, $sample->buyer, $sample->lines, true, $sample->iban);
            $xpath = self::xpath(ZugferdXml::xml($invoice));
            self::assertSame('Muster IT', $xpath->evaluate('string(//ram:SellerTradeParty/ram:Name)'));
            self::assertSame(0.0, $xpath->evaluate('count(//ram:SellerTradeParty/ram:SpecifiedLegalOrganization)'));
        }
    }

    public function testUsesTheEn16931Profile(): void
    {
        $xpath = self::xpath(ZugferdXml::xml(Samples::all()['kleinunternehmer']));
        self::assertSame('urn:cen.eu:en16931:2017', $xpath->evaluate('string(//ram:GuidelineSpecifiedDocumentContextParameter/ram:ID)'));
    }

    public function testCancellationReferencesTheOriginalInvoice(): void
    {
        $xpath = self::xpath(ZugferdXml::xml(Samples::all()['kleinunternehmer-storno']));
        self::assertSame('384', $xpath->evaluate('string(//rsm:ExchangedDocument/ram:TypeCode)'));
        self::assertSame('R-2026-0001', $xpath->evaluate('string(//ram:InvoiceReferencedDocument/ram:IssuerAssignedID)'));
        self::assertSame(0.0, $xpath->evaluate('count(//ram:SpecifiedTradeSettlementPaymentMeans)'));
        self::assertSame('-619.00', $xpath->evaluate('string(//ram:GrandTotalAmount)'));
    }

    public function testACorrectionIsTheExactMirrorOfTheInvoice(): void
    {
        $correction = Samples::all()['korrektur'];
        // -0.083 h at 160 € and a book at 24.90 € less 10 %; the prices stay positive (BR-27).
        self::assertSame([-1328, -2241], array_map(static fn (InvoiceLine $l): int => $l->netCents(), $correction->lines));
        self::assertSame([-252, -157], array_column($correction->vatBreakdown(), 'tax'));
        self::assertSame(-3978, $correction->grossTotal());
        $text = (new Parser())->parseContent(HybridInvoice::create($correction, true)['pdf'])->getText();
        self::assertStringContainsString('-0,083 Std.', $text);
        self::assertStringContainsString('-39,78', $text);
        // Half a cent rounds away from zero on both sides.
        self::assertSame([1, -1], [(new InvoiceLine('x', 500, 'C62', 1))->netCents(), (new InvoiceLine('x', -500, 'C62', 1))->netCents()]);
    }

    public function testEverySampleIsValidAgainstTheSchema(): void
    {
        foreach (Samples::all() as $name => $invoice) {
            $validator = new ZugferdXsdValidator(ZugferdXml::builder($invoice));
            $validator->validate();
            self::assertSame([], $validator->validationErrors(), $name);
        }
    }

    public function testHybridPdfEmbedsTheSameXml(): void
    {
        $invoice = Samples::all()['kleinunternehmer'];
        $files = HybridInvoice::create($invoice, true);

        self::assertStringStartsWith('%PDF-', $files['pdf']);
        self::assertStringContainsString('factur-x.xml', $files['pdf']);
        $read = ZugferdDocumentReader::readAndGuessFromContent($files['xml']);
        $read->getDocumentInformation($number, $type, $date, $invoiceCurrency, $taxCurrency, $documentName, $language, $period);
        self::assertSame('R-2026-0001', $number);
        self::assertSame(HybridInvoice::create($invoice, true), $files, 'Deterministic mode renders the same bytes.');
    }

    public function testRejectsInvalidInvoices(): void
    {
        $samples = Samples::all();
        $base = $samples['kleinunternehmer'];
        $cases = [
            'VAT for a small business' => fn () => new Invoice('R-1', $base->issueDate, $base->deliveryDate, $base->dueDate, $base->seller, $base->buyer, [new InvoiceLine('x', 1000, 'C62', 100, 19)], true, $base->iban),
            'exempt line without reason' => fn () => new Invoice('R-1', $base->issueDate, $base->deliveryDate, $base->dueDate, $base->seller, $base->buyer, [new InvoiceLine('x', 1000, 'C62', 100, 0)], false, $base->iban),
            'bad IBAN' => fn () => new Invoice('R-1', $base->issueDate, $base->deliveryDate, $base->dueDate, $base->seller, $base->buyer, $base->lines, true, 'DE00 0000 0000 0000 0000 00'),
            'no lines' => fn () => new Invoice('R-1', $base->issueDate, $base->deliveryDate, $base->dueDate, $base->seller, $base->buyer, [], true, $base->iban),
            'lower-case number' => fn () => new Invoice('r-1', $base->issueDate, $base->deliveryDate, $base->dueDate, $base->seller, $base->buyer, $base->lines, true, $base->iban),
            'due before issue' => fn () => new Invoice('R-1', $base->issueDate, $base->deliveryDate, new DateTimeImmutable('2020-01-01'), $base->seller, $base->buyer, $base->lines, true, $base->iban),
            'cancellation without original' => fn () => new Invoice('R-1', $base->issueDate, $base->deliveryDate, $base->dueDate, $base->seller, $base->buyer, $base->lines, true, $base->iban, type: Invoice::TYPE_CORRECTION),
            'negative quantity in an invoice' => fn () => new Invoice('R-1', $base->issueDate, $base->deliveryDate, $base->dueDate, $base->seller, $base->buyer, [new InvoiceLine('x', -1000, 'C62', 100)], true, $base->iban),
            'positive quantity in a correction' => fn () => new Invoice('R-1', $base->issueDate, $base->deliveryDate, $base->dueDate, $base->seller, $base->buyer, $base->lines, true, $base->iban, type: Invoice::TYPE_CORRECTION, precedingNumber: 'R-0'),
            'seller without tax id' => fn () => new Invoice('R-1', $base->issueDate, $base->deliveryDate, $base->dueDate, new Party('A', 'B', '1', 'C'), $base->buyer, $base->lines, true, $base->iban),
            'seller without VAT id or identifier' => fn () => new Invoice('R-1', $base->issueDate, $base->deliveryDate, $base->dueDate, new Party('A', 'B', '1', 'C', taxNumber: '1/2/3'), $base->buyer, $base->lines, true, $base->iban),
            'unknown unit' => fn () => new InvoiceLine('x', 1000, 'XYZ', 100),
            'zero quantity' => fn () => new InvoiceLine('x', 0, 'C62', 100),
            '16 percent' => fn () => new InvoiceLine('x', 1000, 'C62', 100, 16),
            'Skonto without days' => fn () => new Invoice('R-1', $base->issueDate, $base->deliveryDate, $base->dueDate, $base->seller, $base->buyer, $base->lines, true, $base->iban, skontoBp: 200),
            'Skonto after the due date' => fn () => new Invoice('R-1', $base->issueDate, $base->deliveryDate, $base->dueDate, $base->seller, $base->buyer, $base->lines, true, $base->iban, skontoBp: 200, skontoDays: 30),
            'Skonto of 100 %' => fn () => new Invoice('R-1', $base->issueDate, $base->deliveryDate, $base->dueDate, $base->seller, $base->buyer, $base->lines, true, $base->iban, skontoBp: 10000, skontoDays: 7),
        ];
        foreach ($cases as $label => $make) {
            try {
                $make();
                self::fail("Accepted: $label");
            } catch (InvalidArgumentException) {
                self::addToAssertionCount(1);
            }
        }
    }

    public function testValidatesIbans(): void
    {
        self::assertTrue(Invoice::isValidIban('DE89 3704 0044 0532 0130 00'));
        self::assertTrue(Invoice::isValidIban('de89370400440532013000'));
        self::assertFalse(Invoice::isValidIban('DE89 3704 0044 0532 0130 01'));
        self::assertFalse(Invoice::isValidIban('not an iban'));
    }

    public function testFormatsGermanNumbers(): void
    {
        $de = new Texts('de');
        self::assertSame("1.234,50\u{00A0}€", $de->money(123450));
        self::assertSame('1,5', $de->quantity(1500));
        self::assertSame('2', $de->quantity(2000));
        self::assertSame('1.000', $de->quantity(1000000));
        self::assertSame('0,25', $de->quantity(250));
        self::assertSame("12,5\u{00A0}%", $de->percent(1250));
        self::assertSame("100\u{00A0}%", $de->percent(10000));
        self::assertSame('29.11.2026', $de->date(new DateTimeImmutable('2026-11-29')));
    }

    public function testFormatsEnglishNumbersAndDates(): void
    {
        $en = new Texts('en');
        self::assertSame("\u{20AC}1,234.50", $en->money(123450));
        self::assertSame("-\u{20AC}12.00", $en->money(-1200));
        self::assertSame('1.5', $en->quantity(1500));
        self::assertSame('1,000', $en->quantity(1000000));
        self::assertSame('12.5%', $en->percent(1250));
        self::assertSame('10%', $en->percent(1000));
        self::assertSame('9 Mar 2026', $en->date(new DateTimeImmutable('2026-03-09')));
        self::assertSame('h', $en->unit('HUR'));
        self::assertSame('Invoice no.', $en->get('invoiceNumber'));
        self::assertSame('This cancellation invoice cancels invoice R-1 in full.', $en->get('cancellationClosing', 'R-1'));
    }

    public function testRefusesUnknownLanguages(): void
    {
        $this->expectException(InvalidArgumentException::class);
        new Texts('fr');
    }

    public function testWritesEnglishTextsIntoTheXml(): void
    {
        $base = Samples::all()['kleinunternehmer'];
        $invoice = new Invoice($base->number, $base->issueDate, $base->deliveryDate, $base->dueDate, $base->seller, $base->buyer, $base->lines, true, $base->iban, language: 'en');
        $xpath = self::xpath(ZugferdXml::xml($invoice));
        self::assertSame((new Texts('en'))->get('smallBusiness'), $xpath->evaluate('string(//ram:ApplicableHeaderTradeSettlement/ram:ApplicableTradeTax/ram:ExemptionReason)'));
        self::assertStringStartsWith('Payable without deduction by ', $xpath->evaluate('string(//ram:SpecifiedTradePaymentTerms/ram:Description)'));
    }

    public function testServicePeriodsReplaceTheDeliveryDate(): void
    {
        $samples = Samples::all();

        $free = self::xpath(ZugferdXml::xml($samples['wartung-kostenlos']));
        self::assertSame(0.0, $free->evaluate('count(//ram:ActualDeliverySupplyChainEvent)'), 'No delivery date (BT-72) beside the periods.');
        self::assertSame('20261201', $free->evaluate('string(//ram:ApplicableHeaderTradeSettlement/ram:BillingSpecifiedPeriod/ram:StartDateTime/udt:DateTimeString)'));
        self::assertSame('20271130', $free->evaluate('string(//ram:SpecifiedLineTradeSettlement/ram:BillingSpecifiedPeriod/ram:EndDateTime/udt:DateTimeString)'));
        self::assertSame('Es ist keine Zahlung fällig.', $free->evaluate('string(//ram:SpecifiedTradePaymentTerms/ram:Description)'));
        self::assertSame(0.0, $free->evaluate('count(//ram:SpecifiedTradePaymentTerms/ram:DueDateDateTime)'));
        self::assertTrue($samples['wartung-kostenlos']->nothingDue());
        // The delivery block is never empty (PEPPOL-EN16931-R008): the buyer is the deliver-to party.
        self::assertSame($samples['wartung-kostenlos']->buyer->name, $free->evaluate('string(//ram:ApplicableHeaderTradeDelivery/ram:ShipToTradeParty/ram:Name)'));
        self::assertSame($samples['wartung-kostenlos']->buyer->city, $free->evaluate('string(//ram:ApplicableHeaderTradeDelivery/ram:ShipToTradeParty/ram:PostalTradeAddress/ram:CityName)'));

        $mixed = self::xpath(ZugferdXml::xml($samples['zeitraeume']));
        self::assertSame(0.0, $mixed->evaluate('count(//ram:ApplicableHeaderTradeSettlement/ram:BillingSpecifiedPeriod)'), 'Different periods: no invoice period.');
        self::assertSame(2.0, $mixed->evaluate('count(//ram:SpecifiedLineTradeSettlement/ram:BillingSpecifiedPeriod)'));
        self::assertSame(0.0, $mixed->evaluate('count(//ram:ActualDeliverySupplyChainEvent)'));
        self::assertFalse($samples['zeitraeume']->nothingDue());

        // A line without a period keeps the delivery date.
        $plain = self::xpath(ZugferdXml::xml($samples['kleinunternehmer']));
        self::assertSame('20261115', $plain->evaluate('string(//ram:ActualDeliverySupplyChainEvent/ram:OccurrenceDateTime/udt:DateTimeString)'));
        self::assertSame(0.0, $plain->evaluate('count(//ram:BillingSpecifiedPeriod)'));
        self::assertSame(0.0, $plain->evaluate('count(//ram:ShipToTradeParty)'), 'With a delivery date no extra deliver-to party.');
    }

    public function testWritesSkontoIntoThePaymentTerms(): void
    {
        $invoice = Samples::all()['skonto'];
        self::assertTrue($invoice->hasSkonto());
        self::assertSame('2026-11-27', $invoice->skontoDate()->format('Y-m-d'));
        // 2 % of 619,00 €.
        self::assertSame(1238, $invoice->skontoCents());
        $xpath = self::xpath(ZugferdXml::xml($invoice));
        $terms = $xpath->evaluate('string(//ram:SpecifiedTradePaymentTerms/ram:Description)');
        self::assertSame("Zahlbar ohne Abzug bis 04.12.2026.\n#SKONTO#TAGE=7#PROZENT=2.00#\n", $terms);
        self::assertSame('20261204', $xpath->evaluate('string(//ram:SpecifiedTradePaymentTerms/ram:DueDateDateTime/udt:DateTimeString)'));
        // Without Skonto the terms stay a single sentence.
        $plain = self::xpath(ZugferdXml::xml(Samples::all()['kleinunternehmer']));
        self::assertStringNotContainsString('#SKONTO#', $plain->evaluate('string(//ram:SpecifiedTradePaymentTerms/ram:Description)'));
    }

    public function testWritesTheDiscountReasonIntoTheLineAllowance(): void
    {
        $samples = Samples::all();
        // The user's reason is the allowance reason (BT-139); the code stays 95 "Discount".
        $xpath = self::xpath(ZugferdXml::xml($samples['regelbesteuert']));
        self::assertSame('Treuerabatt', $xpath->evaluate('string(//ram:SpecifiedLineTradeSettlement/ram:SpecifiedTradeAllowanceCharge/ram:Reason)'));
        self::assertSame('95', $xpath->evaluate('string(//ram:SpecifiedLineTradeSettlement/ram:SpecifiedTradeAllowanceCharge/ram:ReasonCode)'));
        // Without a reason the generic word is written.
        $free = self::xpath(ZugferdXml::xml($samples['wartung-kostenlos']));
        self::assertSame('Rabatt', $free->evaluate('string(//ram:SpecifiedLineTradeSettlement/ram:SpecifiedTradeAllowanceCharge/ram:Reason)'));
        // A reason without a discount is ignored.
        self::assertNull((new InvoiceLine('x', 1000, 'C62', 100, discountReason: 'Kulanz'))->discountReasonText());
        self::assertNull((new InvoiceLine('x', 1000, 'C62', 100, discountBp: 500, discountReason: '  '))->discountReasonText());
    }

    public function testRejectsHalfOrReversedPeriods(): void
    {
        foreach ([[new DateTimeImmutable('2026-12-01'), null], [new DateTimeImmutable('2026-12-02'), new DateTimeImmutable('2026-12-01')]] as [$from, $to]) {
            try {
                new InvoiceLine('Wartung', 1000, 'LS', 100, periodFrom: $from, periodTo: $to);
                self::fail('Expected an exception.');
            } catch (InvalidArgumentException) {
                self::addToAssertionCount(1);
            }
        }
    }

    private static function xpath(string $xml): DOMXPath
    {
        $doc = new DOMDocument();
        self::assertTrue($doc->loadXML($xml));
        $xpath = new DOMXPath($doc);
        $xpath->registerNamespace('rsm', 'urn:un:unece:uncefact:data:standard:CrossIndustryInvoice:100');
        $xpath->registerNamespace('ram', 'urn:un:unece:uncefact:data:standard:ReusableAggregateBusinessInformationEntity:100');
        $xpath->registerNamespace('udt', 'urn:un:unece:uncefact:data:standard:UnqualifiedDataType:100');

        return $xpath;
    }
}
