<?php

declare(strict_types=1);

namespace Cockpit\Invoicing;

use FPDF;

/**
 * Human-readable PDF of an invoice, drawn from the same Invoice object as the XML
 * so that both parts carry the same figures (BMF 15.10.2024, Rz. 31 f.).
 * Fonts are embedded (DejaVu Sans), as PDF/A-3 requires.
 */
final class InvoicePdf
{
    private const LEFT = 20.0;
    private const WIDTH = 170.0;
    /** Bottom margin in mm; the footer on the last page stands there. */
    private const BOTTOM = 30.0;
    /** Space in mm a position longer than a page needs to start on the current page. */
    private const MIN_START = 20.0;

    /**
     * @param array{logo?: array{data: string, type: string}, title?: string, meta?: array<string, string>, closing?: string, watermark?: string, remaining?: list<array{string, string, bool}>} $options
     *        logo: PNG or JPEG bytes printed top left; title, meta and closing replace the invoice's heading,
     *        date block and payment text (used for quotes and order confirmations); watermark: e.g. "ENTWURF"
     */
    public static function render(Invoice $invoice, string $fontDir, array $options = []): string
    {
        $pdf = new class ('P', 'mm', 'A4') extends FPDF {
            private ?int $created = null;

            /** Fixed creation date, so the same invoice always renders to the same bytes. */
            public function setCreated(int $timestamp): void
            {
                $this->created = $timestamp;
            }

            protected function _putinfo(): void
            {
                // _enddoc() sets CreationDate to time() right before this is called.
                if ($this->created !== null) {
                    $this->CreationDate = $this->created;
                }
                parent::_putinfo();
            }
        };
        // FPDF reads font definitions from this directory (see FPDF::AddFont()).
        $pdf->AddFont('DejaVu', '', 'DejaVuSans.json', $fontDir);
        $pdf->AddFont('DejaVu', 'B', 'DejaVuSans-Bold.json', $fontDir);
        $pdf->SetMargins(self::LEFT, 20, 20);
        $pdf->SetAutoPageBreak(true, self::BOTTOM);
        $words = $invoice->texts();
        $title = $options['title'] ?? self::title($invoice);
        $pdf->SetTitle($title . ' ' . $invoice->number, true);
        $pdf->SetAuthor($invoice->seller->name, true);
        $pdf->SetCreator('Steuten IT Cockpit', true);
        $pdf->setCreated($invoice->issueDate->getTimestamp());
        $pdf->AddPage();

        $seller = $invoice->seller;
        $buyer = $invoice->buyer;

        if (isset($options['watermark'])) {
            $pdf->SetFont('DejaVu', 'B', 60);
            $pdf->SetTextColor(225, 225, 225);
            $pdf->SetXY(self::LEFT, 140);
            $pdf->Cell(self::WIDTH, 30, self::encode($options['watermark']), 0, 0, 'C');
            $pdf->SetTextColor(0, 0, 0);
        }
        if (isset($options['logo'])) {
            self::logo($pdf, $options['logo']);
        }

        // Sender line and address block (DIN 5008 window position).
        $pdf->SetFont('DejaVu', '', 7.5);
        $pdf->SetXY(self::LEFT, 47);
        $pdf->Cell(85, 4, self::encode("{$seller->name} · {$seller->street} · {$seller->postcode} {$seller->city}"));
        $pdf->SetFont('DejaVu', '', 10);
        $pdf->SetXY(self::LEFT, 53);
        // The customer's contact person goes below the name (DIN 5008, without "z. Hd.").
        $address = [$buyer->name];
        if ($buyer->contactName !== null && trim($buyer->contactName) !== '' && $buyer->contactName !== $buyer->name) {
            $address[] = $buyer->contactName;
        }
        array_push($address, $buyer->street, "{$buyer->postcode} {$buyer->city}");
        // A buyer abroad gets the country as the last line (DIN 5008, in capitals).
        if ($buyer->countryLine !== null) {
            $address[] = $buyer->countryLine;
        }
        // Left-aligned: MultiCell justifies by default, which spreads a long name over the line.
        $pdf->MultiCell(85, 5, self::encode(implode("\n", $address)), 0, 'L');

        // Seller block on the right.
        $pdf->SetXY(125, 20);
        $pdf->SetFont('DejaVu', 'B', 11);
        $pdf->Cell(65, 6, self::encode($seller->name), 0, 2);
        $pdf->SetFont('DejaVu', '', 9);
        // A sole proprietorship trades under a business name that is not a legal name, so the
        // owner's full name goes right below it (§ 14 Abs. 4 Nr. 1 UStG: the supplier's full name).
        $owner = $seller->separateOwner();
        $contact = array_filter([$owner !== null ? $words->get('owner', $owner) : null, $seller->street, "{$seller->postcode} {$seller->city}", $seller->email, $seller->phone]);
        $pdf->MultiCell(65, 4.5, self::encode(implode("\n", $contact)));

        // Document information.
        $meta = [
            $words->get('invoiceNumber') => $invoice->number,
            $words->get('invoiceDate') => $words->date($invoice->issueDate),
        ];
        // With a service period on every line, the lines say when the service is given.
        if (!$invoice->periodsOnAllLines()) {
            $meta[$words->get('deliveryDate')] = $words->date($invoice->deliveryDate);
        }
        if ($invoice->type === Invoice::TYPE_CORRECTION) {
            $meta[$words->get('cancels')] = (string)$invoice->precedingNumber;
        } elseif (!$invoice->nothingDue()) {
            $meta[$words->get('dueDate')] = $words->date($invoice->dueDate);
        }
        $meta = $options['meta'] ?? $meta;
        $pdf->SetXY(125, 60);
        foreach ($meta as $label => $value) {
            $pdf->SetX(125);
            $pdf->SetFont('DejaVu', '', 9);
            $pdf->Cell(30, 5, self::encode($label));
            $pdf->SetFont('DejaVu', 'B', 9);
            $pdf->Cell(35, 5, self::encode($value), 0, 1, 'R');
        }

        $pdf->SetXY(self::LEFT, 95);
        $pdf->SetFont('DejaVu', 'B', 15);
        $pdf->Cell(self::WIDTH, 8, self::encode($title . ' ' . $invoice->number), 0, 1);
        if ($invoice->note !== null && trim($invoice->note) !== '') {
            $pdf->SetFont('DejaVu', '', 10);
            $pdf->MultiCell(self::WIDTH, 5, self::encode($invoice->note), 0, 'L');
        }
        $pdf->Ln(3);

        // Lines.
        [$pos, $name, $qty, $price, $vat, $amount] = array_map($words->get(...), ['position', 'description', 'quantity', 'unitPrice', 'vat', 'amount']);
        $cols = [[$pos, 12, 'L'], [$name, 78, 'L'], [$qty, 25, 'R'], [$price, 27, 'R'], [$amount, 28, 'R']];
        if (!$invoice->smallBusiness) {
            $cols = [[$pos, 12, 'L'], [$name, 66, 'L'], [$qty, 25, 'R'], [$price, 25, 'R'], [$vat, 14, 'R'], [$amount, 28, 'R']];
        }
        $pdf->SetFont('DejaVu', 'B', 9);
        foreach ($cols as [$label, $w, $align]) {
            $pdf->Cell($w, 7, self::encode($label), 'B', 0, $align);
        }
        $pdf->Ln();
        $pdf->SetFont('DejaVu', '', 9);
        foreach ($invoice->lines as $i => $line) {
            // Cloning draws the position on a copy first, which tells exactly where it would end.
            $trial = clone $pdf;
            self::line($trial, $invoice, $line, $i + 1);
            if ($trial->PageNo() > $pdf->PageNo()) {
                $trial = clone $pdf;
                $trial->AddPage();
                $fresh = $trial->PageNo();
                self::line($trial, $invoice, $line, $i + 1);
                $left = $pdf->GetPageHeight() - self::BOTTOM - $pdf->GetY();
                // A position longer than a whole page has to be split anyway, so it starts right
                // here, unless only its first rows would still fit.
                if ($trial->PageNo() === $fresh || $left < self::MIN_START) {
                    $pdf->AddPage();
                }
            }
            self::line($pdf, $invoice, $line, $i + 1);
        }
        $pdf->Cell(self::WIDTH, 2, '', 'B', 1);
        $pdf->Ln(2);

        // Totals.
        $totals = [];
        // With the new invoice amount below it, the correction's own total is named as such.
        $total = $words->get(isset($options['remaining']) ? 'correctionTotal' : 'total');
        if ($invoice->smallBusiness) {
            $totals[] = [$total, $words->money($invoice->grossTotal()), true];
        } else {
            $totals[] = [$words->get('netTotal'), $words->money($invoice->netTotal()), false];
            foreach ($invoice->vatBreakdown() as $group) {
                $label = $group['category'] === 'E'
                    ? $words->get('exemptOn', $words->money($group['basis']))
                    : $words->get('vatOn', $words->percent($group['rate'] * 100), $words->money($group['basis']));
                $totals[] = [$label, $words->money($group['tax']), false];
            }
            $totals[] = [$total, $words->money($invoice->grossTotal()), true];
        }
        if (isset($options['remaining'])) {
            array_push($totals, ...$options['remaining']);
        }
        foreach ($totals as [$label, $value, $bold]) {
            $pdf->SetFont('DejaVu', $bold ? 'B' : '', $bold ? 10 : 9);
            $pdf->Cell(self::WIDTH - 35, 6, self::encode($label), 0, 0, 'R');
            $pdf->Cell(35, 6, self::encode($value), 0, 1, 'R');
        }
        $pdf->Ln(4);

        $pdf->SetFont('DejaVu', '', 9);
        $notes = [];
        if ($invoice->vatBreakdown() !== [] && in_array('E', array_column($invoice->vatBreakdown(), 'category'), true)) {
            $notes[] = $invoice->exemptionText();
        }
        $notes[] = $options['closing'] ?? ($invoice->type === Invoice::TYPE_CORRECTION
            ? $words->get('cancellationClosing', (string)$invoice->precedingNumber)
            : ($invoice->nothingDue() ? $words->get('noPayment') : ($invoice->hasSkonto()
                ? $words->get('payBySkonto', $words->date($invoice->skontoDate()), $words->percent((int)$invoice->skontoBp),
                    $words->money($invoice->grossTotal() - $invoice->skontoCents()), $words->date($invoice->dueDate))
                : $words->get('payBy', $words->date($invoice->dueDate)))));
        $pdf->MultiCell(self::WIDTH, 5, self::encode(implode("\n", $notes)), 0, 'L');

        // Footer with the seller's mandatory details, on the last page.
        $pdf->SetAutoPageBreak(false);
        $pdf->SetY(-self::BOTTOM);
        $pdf->SetFont('DejaVu', '', 7.5);
        $ids = array_filter([
            $seller->taxNumber !== null ? $words->get('taxNumber', $seller->taxNumber) : null,
            $seller->vatId !== null ? $words->get('vatId', $seller->vatId) : null,
        ]);
        $bank = 'IBAN ' . trim(chunk_split(strtoupper(str_replace(' ', '', $invoice->iban)), 4, ' '))
            . ($invoice->bic !== null ? ' · BIC ' . $invoice->bic : '');
        $pdf->MultiCell(self::WIDTH, 3.8, self::encode(implode("\n", [
            implode(' · ', array_filter([$seller->name, $owner !== null ? $words->get('owner', $owner) : null, $seller->street, "{$seller->postcode} {$seller->city}"])),
            implode(' · ', $ids),
            $bank,
        ])), 'T', 'C');

        return $pdf->Output('S');
    }

    /** Draws one position: its row, then service period, description and discount below the name. */
    private static function line(FPDF $pdf, Invoice $invoice, InvoiceLine $line, int $number): void
    {
        $words = $invoice->texts();
        $nameWidth = $invoice->smallBusiness ? 78 : 66;
        $cells = [
            [(string)$number, 12, 'L'],
            [$line->name, $nameWidth, 'L'],
            [$words->quantity($line->quantityMilli) . ' ' . $words->unit($line->unit), 25, 'R'],
            [$words->money($line->unitPriceCents), $invoice->smallBusiness ? 27 : 25, 'R'],
        ];
        if (!$invoice->smallBusiness) {
            $cells[] = [$words->percent($line->vatRate * 100), 14, 'R'];
        }
        // The position shows quantity times price, so the customer can check it; a discount
        // follows as the position's last sub-line with its deduction in the amount column.
        $cells[] = [$words->money($line->amountBeforeDiscountCents()), 28, 'R'];
        foreach ($cells as [$value, $w, $align]) {
            $pdf->Cell($w, 6, self::encode($value), 0, 0, $align);
        }
        $pdf->Ln();
        $period = self::periodText($line, $words);
        if ($period !== null) {
            $pdf->SetX(self::LEFT + 12);
            $pdf->SetFont('DejaVu', '', 8);
            $pdf->MultiCell($nameWidth, 4, self::encode($period), 0, 'L');
            $pdf->SetFont('DejaVu', '', 9);
        }
        if ($line->description !== null && trim($line->description) !== '') {
            $pdf->SetX(self::LEFT + 12);
            $pdf->SetFont('DejaVu', '', 8);
            $pdf->MultiCell($nameWidth, 4, self::encode($line->description), 0, 'L');
            $pdf->SetFont('DejaVu', '', 9);
        }
        if ($line->discountBp > 0) {
            // A small gap sets the discount apart from the description above it.
            $pdf->Ln(2);
            $pdf->SetX(self::LEFT + 12);
            $pdf->SetFont('DejaVu', '', 8);
            $reason = $line->discountReasonText();
            $text = $reason === null
                ? $words->get('discount', $words->percent($line->discountBp))
                : $words->get('discountWithReason', $words->percent($line->discountBp), $reason);
            $top = $pdf->GetY();
            $pdf->MultiCell($nameWidth, 4, self::encode($text), 0, 'L');
            $bottom = $pdf->GetY();
            // The deduction stands in the amount column on the sub-line's first row. A page break
            // inside the text would leave $top on the previous page, so then it goes on the last row.
            $pdf->SetXY(self::LEFT + self::WIDTH - 28, $bottom > $top ? $top : $bottom - 4);
            $pdf->SetFont('DejaVu', '', 9);
            $pdf->Cell(28, 4, self::encode($words->money(-$line->discountCents())), 0, 0, 'R');
            $pdf->SetY($bottom);
        }
    }

    /**
     * The line's service period as printed below its name: a single day as one date, not as a
     * range. Null without a period, or if the description already has exactly this text on a
     * line of its own (drafts from time entries had "Leistung am …" there).
     */
    public static function periodText(InvoiceLine $line, Texts $words): ?string
    {
        if ($line->periodFrom === null || $line->periodTo === null) {
            return null;
        }
        $from = $words->date($line->periodFrom);
        $to = $words->date($line->periodTo);
        $text = $from === $to ? $words->get('serviceOn', $from) : $words->get('servicePeriod', $from, $to);
        $described = array_map(trim(...), explode("\n", $line->description ?? ''));

        return in_array($text, $described, true) ? null : $text;
    }

    /**
     * The logo in the top left corner, at most 70 x 25 mm, keeping its proportions.
     *
     * @param array{data: string, type: string} $logo
     */
    public static function logo(FPDF $pdf, array $logo): void
    {
        $type = match ($logo['type']) {
            'image/png' => 'png',
            'image/jpeg' => 'jpg',
            default => throw new \InvalidArgumentException('The logo must be a PNG or JPEG image.'),
        };
        $size = getimagesizefromstring($logo['data']);
        if ($size === false || $size[0] <= 0 || $size[1] <= 0) {
            throw new \InvalidArgumentException('The logo cannot be read.');
        }
        $scale = min(70 / $size[0], 25 / $size[1]);
        // FPDF reads images from files only.
        $file = tempnam(sys_get_temp_dir(), 'logo');
        if ($file === false) {
            throw new \RuntimeException('No temporary file for the logo.');
        }
        try {
            file_put_contents($file, $logo['data']);
            $pdf->Image($file, self::LEFT, 15, $size[0] * $scale, $size[1] * $scale, $type);
        } finally {
            unlink($file);
        }
    }

    public static function title(Invoice $invoice): string
    {
        return $invoice->texts()->get($invoice->type === Invoice::TYPE_CORRECTION ? 'cancellation' : 'invoice');
    }

    /** FPDF's core encoding is Windows-1252; characters outside it become "?". */
    public static function encode(string $utf8): string
    {
        return (string)mb_convert_encoding($utf8, 'Windows-1252', 'UTF-8');
    }
}
