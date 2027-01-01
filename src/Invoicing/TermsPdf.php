<?php

declare(strict_types=1);

namespace Cockpit\Invoicing;

use DateTimeImmutable;
use InvalidArgumentException;

/**
 * The general terms and conditions (AGB) as a PDF of their own, attached to quotes and
 * order confirmations. Plain text in, one rule of markup: a line starting with "# " is a
 * heading. The terms are German for every customer, so the page is too.
 */
final class TermsPdf
{
    /** @param array{data: string, type: string}|null $logo */
    public static function render(string $text, DateTimeImmutable $date, string $name, ?string $owner, string $address, string $fontDir, ?array $logo = null): string
    {
        if (trim($text) === '') {
            throw new InvalidArgumentException('The terms are empty.');
        }
        $words = new Texts('de');
        $sender = implode(' · ', array_filter([$name, $owner !== null ? $words->get('owner', $owner) : null, $address]));

        $pdf = new TextPdf($words->get('terms'), $name, $sender, $fontDir, $logo);
        $pdf->title($words->get('terms'));
        $pdf->paragraph($name . ' · ' . $words->get('termsVersion', $words->date($date)), 9);
        $pdf->Ln(3);

        foreach (explode("\n", str_replace("\r\n", "\n", trim($text))) as $line) {
            $line = trim($line);
            if ($line === '') {
                $pdf->Ln(2);
            } elseif (str_starts_with($line, '# ')) {
                $pdf->heading(substr($line, 2));
            } else {
                $pdf->paragraph($line);
            }
        }

        return $pdf->Output('S');
    }
}
