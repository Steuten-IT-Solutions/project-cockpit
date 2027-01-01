<?php

declare(strict_types=1);

namespace Cockpit\Tests\Unit;

use Cockpit\Invoicing\HybridInvoice;
use Cockpit\Invoicing\Invoice;
use Cockpit\Invoicing\InvoiceLine;
use Cockpit\Invoicing\InvoicePdf;
use Cockpit\Invoicing\Samples;
use PHPUnit\Framework\TestCase;
use Smalot\PdfParser\Parser;

/** Page breaks between the positions of an invoice. */
final class InvoicePdfTest extends TestCase
{
    /**
     * @param list<InvoiceLine> $lines
     * @return list<string> the text of each page
     */
    private static function pages(array $lines): array
    {
        $sample = Samples::all()['kleinunternehmer'];
        $invoice = new Invoice(
            $sample->number, $sample->issueDate, $sample->deliveryDate, $sample->dueDate,
            $sample->seller, $sample->buyer, $lines, true, $sample->iban,
        );
        $pdf = (new Parser())->parseContent(InvoicePdf::render($invoice, HybridInvoice::fontDir()));

        return array_values(array_map(static fn ($page): string => $page->getText(), $pdf->getPages()));
    }

    /** A position with one marked description row per entry, e.g. "A-1" to "A-5". */
    private static function line(string $mark, int $rows, int $discountBp = 0): InvoiceLine
    {
        $description = implode("\n", array_map(static fn (int $n): string => "$mark-$n.", range(1, $rows)));

        return new InvoiceLine("Position $mark", 1000, 'HUR', 9000, description: $description, discountBp: $discountBp);
    }

    public function testMovesAPositionThatDoesNotFitToTheNextPage(): void
    {
        // Every length of the first position puts the page break at another row of the second one.
        $moved = 0;
        foreach (range(20, 40) as $rows) {
            $pages = self::pages([self::line('A', $rows), self::line('B', 6, 1000)]);
            $home = array_keys(array_filter($pages, static fn (string $text): bool => str_contains($text, 'Position B')));
            self::assertCount(1, $home);
            foreach (['B-1.', 'B-6.', '-9,00'] as $part) {
                self::assertStringContainsString($part, $pages[$home[0]], "$rows rows before the position");
            }
            $moved += $home[0];
        }
        self::assertGreaterThan(0, $moved);
        self::assertLessThan(21, $moved, 'A position that fits stays on the first page.');
    }

    public function testSplitsOnlyAPositionLongerThanAPage(): void
    {
        $pages = self::pages([self::line('A', 2), self::line('B', 80)]);
        self::assertStringContainsString('B-1.', $pages[0], 'It starts below the position before it.');
        self::assertStringContainsString('B-80.', $pages[1]);
        self::assertCount(2, $pages);
    }

    public function testDoesNotStartALongPositionAtTheVeryBottom(): void
    {
        $pages = self::pages([self::line('A', 34), self::line('B', 80)]);
        self::assertStringNotContainsString('Position B', $pages[0]);
        self::assertStringContainsString('Position B', $pages[1]);
    }

    public function testPrintsAServicePeriodOfOneDayAsASingleDateOnce(): void
    {
        $day = new \DateTimeImmutable('2026-12-16');
        foreach (['Einrichtung Drucker', "Leistung am 16.12.2026\nEinrichtung Drucker"] as $description) {
            $text = implode("\n", self::pages([new InvoiceLine('IT-Support', 1250, 'HUR', 16000, description: $description, periodFrom: $day, periodTo: $day)]));
            self::assertSame(1, substr_count($text, '16.12.2026'), $text);
            self::assertStringContainsString('Leistung am 16.12.2026', $text);
            self::assertStringNotContainsString('Leistungszeitraum', $text);
        }
        $range = implode("\n", self::pages([new InvoiceLine('IT-Support', 1250, 'HUR', 16000, periodFrom: $day, periodTo: $day->modify('+1 day'))]));
        self::assertStringContainsString('Leistungszeitraum 16.12.2026 – 17.12.2026', $range);
    }
}
