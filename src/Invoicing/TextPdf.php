<?php

declare(strict_types=1);

namespace Cockpit\Invoicing;

use FPDF;

/**
 * An A4 page for running text (terms, withdrawal notice): logo and title on top, the sender
 * and the page number at the foot of every page.
 */
final class TextPdf extends FPDF
{
    private const LEFT = 20.0;
    private const WIDTH = 170.0;
    private const BOTTOM = 25.0;

    /** @param array{data: string, type: string}|null $logo */
    public function __construct(string $title, string $author, private readonly string $sender, string $fontDir, ?array $logo)
    {
        parent::__construct('P', 'mm', 'A4');
        $this->AliasNbPages();
        $this->AddFont('DejaVu', '', 'DejaVuSans.json', $fontDir);
        $this->AddFont('DejaVu', 'B', 'DejaVuSans-Bold.json', $fontDir);
        $this->SetMargins(self::LEFT, 20, 20);
        $this->SetAutoPageBreak(true, self::BOTTOM);
        $this->SetTitle($title, true);
        $this->SetAuthor($author, true);
        $this->SetCreator('Steuten IT Cockpit', true);
        $this->AddPage();
        if ($logo !== null) {
            InvoicePdf::logo($this, $logo);
            $this->SetY(47);
        }
    }

    /** Called by FPDF at the end of every page. */
    public function Footer(): void
    {
        $this->SetY(-18);
        $this->SetFont('DejaVu', '', 7.5);
        $this->Cell(0, 4, InvoicePdf::encode($this->sender), 'T', 2, 'C');
        $this->Cell(0, 4, InvoicePdf::encode('Seite ' . $this->PageNo() . ' von {nb}'), 0, 0, 'C');
    }

    public function title(string $text): void
    {
        $this->SetFont('DejaVu', 'B', 15);
        $this->MultiCell(self::WIDTH, 8, InvoicePdf::encode($text), 0, 'L');
    }

    public function heading(string $text): void
    {
        // A heading never stands alone at the foot of a page.
        if ($this->GetY() > $this->GetPageHeight() - self::BOTTOM - 20) {
            $this->AddPage();
        }
        $this->Ln(2);
        $this->SetFont('DejaVu', 'B', 10.5);
        $this->MultiCell(self::WIDTH, 6, InvoicePdf::encode($text), 0, 'L');
    }

    public function paragraph(string $text, float $size = 9.5): void
    {
        $this->SetFont('DejaVu', '', $size);
        $this->MultiCell(self::WIDTH, 5, InvoicePdf::encode($text), 0, 'L');
    }

    /** A label with a line below it to write on by hand. */
    public function field(string $label): void
    {
        $this->paragraph($label);
        $this->Ln(8);
        $this->Line(self::LEFT, $this->GetY(), self::LEFT + self::WIDTH, $this->GetY());
        $this->Ln(2);
    }
}
