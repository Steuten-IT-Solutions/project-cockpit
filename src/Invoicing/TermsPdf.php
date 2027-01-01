<?php

declare(strict_types=1);

namespace Cockpit\Invoicing;

use DateTimeImmutable;
use FPDF;
use InvalidArgumentException;

/**
 * The general terms and conditions (AGB) as a PDF of their own, attached to quotes and
 * order confirmations. Plain text in, one rule of markup: a line starting with "# " is a
 * heading. The terms are German for every customer, so the page is too.
 */
final class TermsPdf
{
    private const LEFT = 20.0;
    private const WIDTH = 170.0;
    private const BOTTOM = 25.0;

    /** @param array{data: string, type: string}|null $logo */
    public static function render(string $text, DateTimeImmutable $date, string $name, ?string $owner, string $address, string $fontDir, ?array $logo = null): string
    {
        if (trim($text) === '') {
            throw new InvalidArgumentException('The terms are empty.');
        }
        $words = new Texts('de');
        $version = $words->get('termsVersion', $words->date($date));
        $sender = implode(' · ', array_filter([$name, $owner !== null ? $words->get('owner', $owner) : null, $address]));

        $pdf = new class ('P', 'mm', 'A4') extends FPDF {
            public string $footer = '';

            /** Called by FPDF at the end of every page. */
            public function Footer(): void
            {
                $this->SetY(-18);
                $this->SetFont('DejaVu', '', 7.5);
                $this->Cell(0, 4, $this->footer, 'T', 2, 'C');
                $this->Cell(0, 4, InvoicePdf::encode('Seite ' . $this->PageNo() . ' von {nb}'), 0, 0, 'C');
            }
        };
        $pdf->footer = InvoicePdf::encode($sender);
        $pdf->AliasNbPages();
        $pdf->AddFont('DejaVu', '', 'DejaVuSans.json', $fontDir);
        $pdf->AddFont('DejaVu', 'B', 'DejaVuSans-Bold.json', $fontDir);
        $pdf->SetMargins(self::LEFT, 20, 20);
        $pdf->SetAutoPageBreak(true, self::BOTTOM);
        $pdf->SetTitle($words->get('terms'), true);
        $pdf->SetAuthor($name, true);
        $pdf->SetCreator('Steuten IT Cockpit', true);
        $pdf->AddPage();
        if ($logo !== null) {
            InvoicePdf::logo($pdf, $logo);
            $pdf->SetY(47);
        }
        $pdf->SetFont('DejaVu', 'B', 15);
        $pdf->MultiCell(self::WIDTH, 8, InvoicePdf::encode($words->get('terms')), 0, 'L');
        $pdf->SetFont('DejaVu', '', 9);
        $pdf->MultiCell(self::WIDTH, 5, InvoicePdf::encode($name . ' · ' . $version), 0, 'L');
        $pdf->Ln(3);

        foreach (explode("\n", str_replace("\r\n", "\n", trim($text))) as $line) {
            $line = trim($line);
            if ($line === '') {
                $pdf->Ln(2);
                continue;
            }
            $heading = str_starts_with($line, '# ');
            if ($heading) {
                // A heading never stands alone at the foot of a page.
                if ($pdf->GetY() > $pdf->GetPageHeight() - self::BOTTOM - 20) {
                    $pdf->AddPage();
                }
                $pdf->Ln(2);
                $line = substr($line, 2);
            }
            $pdf->SetFont('DejaVu', $heading ? 'B' : '', $heading ? 10.5 : 9.5);
            $pdf->MultiCell(self::WIDTH, $heading ? 6 : 5, InvoicePdf::encode($line), 0, 'L');
        }

        return $pdf->Output('S');
    }
}
