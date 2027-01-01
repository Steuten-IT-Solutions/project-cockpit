<?php

declare(strict_types=1);

namespace Cockpit\Tests\Unit;

use Cockpit\Invoicing\JsonDocument;
use InvalidArgumentException;
use PHPUnit\Framework\TestCase;
use Smalot\PdfParser\Parser;

final class SignaturePdfTest extends TestCase
{
    /** @return array<string, mixed> */
    private static function document(): array
    {
        return [
            'title' => 'Auftrag',
            'seller' => ['name' => 'Steuten IT Solutions', 'street' => 'Musterweg 1', 'postcode' => '48143', 'city' => 'Münster'],
            'facts' => [['label' => 'Leistung', 'value' => 'Laptop einrichten']],
            'signatures' => [['heading' => 'Auftrag', 'sentences' => ['Ich beauftrage.'], 'strokes' => [[[0, 0], [3000, 1000]], [[5, 5]]], 'caption' => 'Erika Muster']],
            'before' => [],
            'after' => [],
        ];
    }

    public function testMergesTheSignedPageWithTheOtherPapers(): void
    {
        $page = JsonDocument::signature(self::document());
        $merged = JsonDocument::signature(['before' => [base64_encode($page)], 'after' => [base64_encode($page), base64_encode($page)]] + self::document());

        self::assertCount(1, (new Parser())->parseContent($page)->getPages());
        self::assertCount(4, (new Parser())->parseContent($merged)->getPages());
        self::assertStringContainsString('Laptop einrichten', (new Parser())->parseContent($page)->getText());
    }

    public function testPrintsAConfirmationByLinkAndTheOnlineWithdrawal(): void
    {
        $document = self::document();
        $document['signatures'] = [['heading' => 'Auftrag', 'sentences' => ['Ich beauftrage.'], 'strokes' => [], 'caption' => 'Per Link bestätigt', 'confirmed' => true]];
        self::assertStringContainsString('Per Link bestätigt', (new Parser())->parseContent(JsonDocument::signature($document))->getText());

        $text = static fn (array $data): string => (string)preg_replace('/\s+/', ' ', (new Parser())->parseContent(JsonDocument::withdrawal($data))->getText());
        $seller = ['seller' => $document['seller']];
        self::assertStringContainsString('auch online unter https://example.org/widerruf ausüben.', $text($seller + ['onlineUrl' => 'https://example.org/widerruf']));
        self::assertStringNotContainsString('auch online unter', $text($seller));
    }

    public function testRefusesPointsOutsideThePad(): void
    {
        $document = self::document();
        $document['signatures'] = [['heading' => 'x', 'sentences' => [], 'strokes' => [[[0, 1001]]], 'caption' => 'x']];
        $this->expectException(InvalidArgumentException::class);
        JsonDocument::signature($document);
    }
}
