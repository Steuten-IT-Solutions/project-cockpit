<?php

declare(strict_types=1);

namespace Cockpit\Invoicing;

use InvalidArgumentException;
use setasign\Fpdi\Fpdi;
use setasign\Fpdi\PdfParser\StreamReader;

/**
 * What a customer signed on site or confirmed by link, as one PDF: the quote or order (if there is one), the page with
 * the declarations and the drawn signatures, then the terms and the withdrawal notice. Without
 * strokes the page is the version to read before signing, with empty lines.
 *
 * The sentences come from the caller (app/shared/lib/signatures.ts), so the customer reads on
 * the screen exactly what is printed here.
 */
final class SignaturePdf
{
    /** The pad's size in its own units, see PAD in app/shared/lib/signatures.ts. */
    private const PAD_WIDTH = 3000;
    private const PAD_HEIGHT = 1000;
    /** The drawing in the PDF, in mm. */
    private const WIDTH = 75.0;
    private const HEIGHT = 25.0;

    /**
     * @param array{data: string, type: string}|null $logo
     * @param list<array{label: string, value: string}> $facts
     * @param list<array{heading: string, sentences: list<string>, strokes: list<list<array{int, int}>>, caption: string, confirmed: bool}> $signatures
     * @param list<string> $before PDFs placed before the page
     * @param list<string> $after PDFs placed after it
     */
    public static function render(Party $seller, string $fontDir, ?array $logo, string $title, array $facts, array $signatures, array $before, array $after): string
    {
        $owner = $seller->separateOwner();
        $sender = implode(' · ', array_filter([
            $seller->name,
            $owner !== null ? (new Texts('de'))->get('owner', $owner) : null,
            $seller->street,
            "{$seller->postcode} {$seller->city}",
            $seller->phone,
            $seller->email,
        ]));
        $pdf = new TextPdf($title, $seller->name, $sender, $fontDir, $logo);
        $pdf->title($title);
        $pdf->Ln(2);
        foreach ($facts as $fact) {
            $pdf->heading($fact['label']);
            $pdf->paragraph($fact['value']);
        }
        foreach ($signatures as $signature) {
            $pdf->Ln(3);
            $pdf->heading($signature['heading']);
            foreach ($signature['sentences'] as $sentence) {
                $pdf->paragraph($sentence);
                $pdf->Ln(1.5);
            }
            if ($signature['confirmed']) {
                // Agreed by link: nothing was drawn, the caption says who confirmed it, when and how.
                $pdf->paragraph($signature['caption']);
            } else {
                self::signature($pdf, $signature['strokes'], $signature['caption']);
            }
        }
        $page = $pdf->Output('S');

        return $before === [] && $after === [] ? $page : self::merge([...$before, $page, ...$after], $title, $seller->name);
    }

    /** @param list<list<array{int, int}>> $strokes */
    private static function signature(TextPdf $pdf, array $strokes, string $caption): void
    {
        // The drawing and its line stay together on one page.
        if ($pdf->GetY() + self::HEIGHT + 14 > $pdf->GetPageHeight() - 25) {
            $pdf->AddPage();
        }
        $left = 20.0;
        $top = $pdf->GetY() + 1;
        $pdf->SetLineWidth(0.5);
        $pdf->SetDrawColor(20, 40, 110);
        $scale = self::WIDTH / self::PAD_WIDTH;
        foreach ($strokes as $stroke) {
            $last = null;
            foreach ($stroke as [$x, $y]) {
                if ($x < 0 || $x > self::PAD_WIDTH || $y < 0 || $y > self::PAD_HEIGHT) {
                    throw new InvalidArgumentException('A point of the signature lies outside the pad.');
                }
                $point = [$left + $x * $scale, $top + $y * $scale];
                // A single point (an i-dot) becomes a very short line.
                $from = $last ?? [$point[0] - 0.1, $point[1]];
                $pdf->Line($from[0], $from[1], $point[0], $point[1]);
                $last = $point;
            }
        }
        $pdf->SetDrawColor(0);
        $pdf->SetLineWidth(0.2);
        $pdf->Line($left, $top + self::HEIGHT + 1, $left + 110, $top + self::HEIGHT + 1);
        $pdf->SetY($top + self::HEIGHT + 2);
        $pdf->paragraph($caption, 8.5);
    }

    /** @param list<string> $files */
    private static function merge(array $files, string $title, string $author): string
    {
        $pdf = new Fpdi('P', 'mm', 'A4');
        $pdf->SetTitle($title, true);
        $pdf->SetAuthor($author, true);
        $pdf->SetCreator('Steuten IT Cockpit', true);
        foreach ($files as $file) {
            $count = $pdf->setSourceFile(StreamReader::createByString($file));
            for ($i = 1; $i <= $count; $i++) {
                $page = $pdf->importPage($i);
                $pdf->AddPage();
                $pdf->useTemplate($page, 0, 0, 210);
            }
        }

        return $pdf->Output('S');
    }
}
