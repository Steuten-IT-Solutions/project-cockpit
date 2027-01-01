<?php

declare(strict_types=1);

namespace Cockpit\Tests\Unit;

use Cockpit\Invoicing\HybridInvoice;
use Cockpit\Invoicing\IncomingReader;
use Cockpit\Invoicing\Invoice;
use Cockpit\Invoicing\InvoicePdf;
use Cockpit\Invoicing\JsonDocument;
use InvalidArgumentException;
use PHPUnit\Framework\TestCase;
use Smalot\PdfParser\Parser;

/** The JSON bridge to the Nuxt cockpit (bin/invoice.php) and the reader for incoming e-invoices. */
final class JsonDocumentTest extends TestCase
{
    /** @return array<string, mixed> */
    private static function document(): array
    {
        return [
            'mode' => 'invoice',
            'number' => 'R-2026-0001',
            'issueDate' => '2026-11-26',
            'deliveryDate' => '2026-11-20',
            'dueDate' => '2026-12-10',
            'seller' => ['name' => 'Steuten IT Solutions', 'street' => 'Musterweg 1', 'postcode' => '48143', 'city' => 'Münster', 'country' => 'DE', 'vatId' => 'DE463748776', 'email' => 'info@example.org'],
            'buyer' => ['name' => 'Kunde GmbH', 'street' => 'Weg 2', 'postcode' => '10115', 'city' => 'Berlin', 'country' => 'DE'],
            'lines' => [['name' => 'Beratung', 'description' => null, 'quantityMilli' => 1500, 'unit' => 'HUR', 'unitPriceCents' => 9000, 'vatRate' => 0]],
            'smallBusiness' => true,
            'iban' => 'DE89370400440532013000',
            'logo' => ['data' => base64_encode((string)file_get_contents(dirname(__DIR__) . '/fixtures/logo.png')), 'type' => 'image/png'],
        ];
    }

    public function testBuildsTheInvoiceFromJson(): void
    {
        $invoice = JsonDocument::invoice(self::document());
        self::assertSame('R-2026-0001', $invoice->number);
        self::assertSame(13500, $invoice->grossTotal());
        self::assertSame(Invoice::TYPE_INVOICE, $invoice->type);
        self::assertSame('DE463748776', $invoice->seller->vatId);
        self::assertSame('Gültig bis', array_keys(JsonDocument::options(['mode' => 'quote'] + self::document(), $invoice)['meta'] ?? [])[2]);
        self::assertSame('ENTWURF', JsonDocument::options(['mode' => 'draft'] + self::document(), $invoice)['watermark'] ?? null);
        // A quote not issued yet keeps the quote's heading and gets the watermark too.
        $quoteDraft = JsonDocument::options(['mode' => 'quote', 'draft' => true] + self::document(), $invoice);
        self::assertSame(['Angebot', 'ENTWURF'], [$quoteDraft['title'] ?? null, $quoteDraft['watermark'] ?? null]);
    }

    public function testPrintsTheNoticeOnlyWithTerms(): void
    {
        $invoice = JsonDocument::invoice(self::document());
        $closing = static fn (array $data): string => JsonDocument::options($data + self::document(), $invoice)['closing'] ?? '';
        self::assertStringNotContainsString('Geschäftsbedingungen', $closing(['mode' => 'quote']));
        self::assertStringContainsString('(Stand: 01.01.2027). Mit der Annahme dieses Angebots', $closing(['mode' => 'quote', 'termsDate' => '2027-01-01']));
        self::assertStringEndsWith('Geschäftsbedingungen (Stand: 01.01.2027).', $closing(['mode' => 'order', 'termsDate' => '2027-01-01']));
        self::assertSame('', $closing(['termsDate' => '2027-01-01']), 'An invoice never carries the notice.');
        self::assertStringEndsWith("\n\nDie Belehrung über Ihr Widerrufsrecht als Verbraucher ist beigefügt.", $closing(['mode' => 'quote', 'termsDate' => '2027-01-01', 'withdrawal' => true]));
        self::assertSame('', $closing(['withdrawal' => true]), 'An invoice never carries the withdrawal notice.');
    }

    public function testRendersTheStatutoryWithdrawalNotice(): void
    {
        $data = self::document();
        $data['seller']['ownerName'] = 'Erika Beispiel';
        $pages = array_map(static fn ($p): string => (string) preg_replace('/\s+/u', ' ', $p->getText()), (new Parser())->parseContent(JsonDocument::withdrawal($data))->getPages());
        self::assertCount(3, $pages);
        // The model of 19 June 2026: "Brief oder eine E-Mail", no fax; the blanks are filled.
        foreach (['binnen vierzehn Tagen ohne Angabe von Gründen', 'Inhaber Erika Beispiel', 'ein mit der Post versandter Brief oder eine E-Mail', 'Haben Sie verlangt, dass die Dienstleistungen während der Widerrufsfrist beginnen soll'] as $part) {
            self::assertStringContainsString($part, $pages[0]);
        }
        self::assertStringContainsString('(*) Unzutreffendes streichen.', $pages[1]);
        self::assertStringContainsString('Ich verlange ausdrücklich', $pages[2]);
    }

    public function testRendersTheTerms(): void
    {
        $data = ['text' => "# 1. Haftung\n" . str_repeat("Wir haften „unbeschränkt“ bei Vorsatz (§ 276 BGB).\n\n", 60), 'date' => '2027-01-01'] + self::document();
        $pages = (new Parser())->parseContent(JsonDocument::terms($data))->getPages();
        self::assertCount(2, $pages);
        $text = $pages[0]->getText();
        foreach (['Allgemeine Geschäftsbedingungen', 'Stand: 01.01.2027', '1. Haftung', '„unbeschränkt“', 'Seite 1 von 2'] as $part) {
            self::assertStringContainsString($part, $text);
        }
        self::assertStringNotContainsString('# 1.', $text);
        $this->expectException(InvalidArgumentException::class);
        JsonDocument::terms(['text' => ' '] + $data);
    }

    public function testTakesTheCountryLineOfABuyerAbroad(): void
    {
        self::assertNull(JsonDocument::invoice(self::document())->buyer->countryLine);
        $data = self::document();
        $data['buyer'] = ['country' => 'AT', 'postcode' => '1010', 'city' => 'Wien', 'countryLine' => 'ÖSTERREICH'] + $data['buyer'];
        $data['seller']['countryLine'] = 'DEUTSCHLAND';
        $invoice = JsonDocument::invoice($data);
        self::assertSame('ÖSTERREICH', $invoice->buyer->countryLine);
        self::assertNull($invoice->seller->countryLine, 'Only the address window prints a country.');
        self::assertStringStartsWith('%PDF', HybridInvoice::create($invoice, true, JsonDocument::options($data, $invoice))['pdf']);
    }

    public function testTakesTheOwnerOfTheSellerOnly(): void
    {
        self::assertNull(JsonDocument::invoice(self::document())->seller->ownerName);
        $data = self::document();
        $data['seller']['ownerName'] = 'Christian Steuten';
        $data['buyer']['ownerName'] = 'Someone Else';
        $invoice = JsonDocument::invoice($data);
        self::assertSame('Christian Steuten', $invoice->seller->separateOwner());
        self::assertNull($invoice->buyer->ownerName, 'Only the seller prints an owner.');
        self::assertStringStartsWith('%PDF', HybridInvoice::create($invoice, true, JsonDocument::options($data, $invoice))['pdf']);
    }

    public function testBuildsDiscountsAndPartialCorrections(): void
    {
        $data = self::document();
        $data['lines'][0]['discountBp'] = 1000;
        self::assertSame(12150, JsonDocument::invoice($data)->grossTotal(), '10 % off 135.00 €.');
        self::assertNull(JsonDocument::invoice($data)->lines[0]->discountReason);
        $data['lines'][0]['discountReason'] = 'Treuerabatt';
        self::assertSame('Treuerabatt', JsonDocument::invoice($data)->lines[0]->discountReasonText());

        $correction = ['type' => '381', 'precedingNumber' => 'R-2026-0001', 'correction' => true, 'number' => 'R-2026-0002'] + $data;
        self::assertSame(['384', -12150], [JsonDocument::invoice($correction)->type, JsonDocument::invoice($correction)->grossTotal()], 'Stored as a positive 381, issued as a negative 384.');
        $options = JsonDocument::options($correction, JsonDocument::invoice($correction));
        self::assertSame('Rechnungskorrektur', $options['title'] ?? null);
        self::assertSame('R-2026-0001', $options['meta']['Korrektur zu'] ?? null);
        self::assertArrayNotHasKey('remaining', $options);
        $remaining = JsonDocument::options(['previousGrossCents' => 20000] + $correction, JsonDocument::invoice($correction))['remaining'] ?? [];
        self::assertSame([['Bisheriger Betrag der Rechnung R-2026-0001', "200,00\u{00A0}€", false], ['Neuer Rechnungsbetrag', "78,50\u{00A0}€", true]], $remaining);
        // Without the flag a 381 stays a cancellation with the standard heading.
        $cancellation = ['correction' => false] + $correction;
        self::assertArrayNotHasKey('title', JsonDocument::options($cancellation, JsonDocument::invoice($cancellation)));
    }

    public function testTakesServicePeriodsPerLine(): void
    {
        $data = self::document();
        $data['lines'][0] += ['periodFrom' => '2026-12-01', 'periodTo' => '2027-11-30'];
        $invoice = JsonDocument::invoice($data);
        self::assertSame('2026-12-01', $invoice->lines[0]->periodFrom?->format('Y-m-d'));
        self::assertTrue($invoice->periodsOnAllLines());
        $correction = ['type' => '381', 'precedingNumber' => 'R-2026-0001', 'correction' => true, 'number' => 'R-2026-0002'] + $data;
        self::assertArrayNotHasKey('Leistungsdatum', JsonDocument::options($correction, JsonDocument::invoice($correction))['meta'] ?? []);
        self::assertFalse(JsonDocument::invoice(self::document())->periodsOnAllLines());
        $data['lines'][0]['periodTo'] = '30.11.2027';
        $this->expectException(InvalidArgumentException::class);
        JsonDocument::invoice($data);
    }

    public function testPrintsTheCustomersLanguage(): void
    {
        $data = ['language' => 'en'] + self::document();
        $invoice = JsonDocument::invoice($data);
        self::assertSame('en', $invoice->language);
        self::assertSame('de', JsonDocument::invoice(self::document())->language, 'Without a language the document stays German.');
        $quote = JsonDocument::options(['mode' => 'quote', 'draft' => true] + $data, $invoice);
        self::assertSame(['Quotation', 'DRAFT', '10 Dec 2026'], [$quote['title'] ?? null, $quote['watermark'] ?? null, $quote['meta']['Valid until'] ?? null]);
        $correction = ['type' => '381', 'precedingNumber' => 'R-2026-0001', 'correction' => true, 'number' => 'R-2026-0002'] + $data;
        self::assertSame('Credit note', JsonDocument::options($correction, JsonDocument::invoice($correction))['title'] ?? null);
        // The English PDF still renders (FPDF's encoding has no gaps for these texts).
        $files = HybridInvoice::create($invoice, true, JsonDocument::options($data, $invoice));
        self::assertStringStartsWith('%PDF', $files['pdf']);
        self::assertStringContainsString('Section 19', $files['xml']);
    }

    public function testRefusesUnknownLanguages(): void
    {
        $this->expectException(InvalidArgumentException::class);
        JsonDocument::invoice(['language' => 'fr'] + self::document());
    }

    public function testRefusesInvalidInput(): void
    {
        $this->expectException(InvalidArgumentException::class);
        JsonDocument::invoice(['issueDate' => '2026-02-30'] + self::document());
    }

    public function testRefusesUnknownModes(): void
    {
        $this->expectException(InvalidArgumentException::class);
        JsonDocument::mode(['mode' => 'letter']);
    }

    public function testReadsBackWhatItIssued(): void
    {
        $invoice = JsonDocument::invoice(self::document());
        $files = HybridInvoice::create($invoice, true, JsonDocument::options(self::document(), $invoice));
        foreach ([$files['pdf'], $files['xml']] as $bytes) {
            $read = IncomingReader::read($bytes);
            self::assertSame('R-2026-0001', $read['number']);
            self::assertSame('Steuten IT Solutions', $read['supplier']['name']);
            self::assertSame('DE463748776', $read['supplier']['vatId']);
            self::assertSame('DE89370400440532013000', $read['iban']);
            self::assertSame(13500, $read['grossCents']);
            self::assertSame('2026-12-10', $read['dueDate']);
            self::assertCount(1, $read['lines']);
        }
        self::assertSame('zugferd-pdf', IncomingReader::read($files['pdf'])['format']);
    }

    public function testRefusesFilesWithoutAnEInvoice(): void
    {
        $invoice = JsonDocument::invoice(self::document());
        $plain = InvoicePdf::render($invoice, HybridInvoice::fontDir());
        $this->expectException(InvalidArgumentException::class);
        IncomingReader::read($plain);
    }
}
