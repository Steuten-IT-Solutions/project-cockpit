<?php

declare(strict_types=1);

namespace Cockpit\Invoicing;

use DateInterval;
use DateTimeImmutable;
use InvalidArgumentException;

/**
 * An outgoing invoice with everything that is printed and written to the XML.
 * Amounts are whole cents in EUR.
 *
 * VAT categories follow EN 16931 (UNTDID 5305): "S" standard rate, "E" exempt.
 * A small business (Kleinunternehmer, § 19 UStG) shows no VAT at all; its lines
 * use category "E" with the exemption reason SMALL_BUSINESS_NOTE.
 */
final readonly class Invoice
{
    public const TYPE_INVOICE = '380';
    /**
     * Cancellation or partial correction of an invoice (UNTDID 1001 "Corrected invoice"). XRechnung
     * keeps 381 for credits without regard to an earlier invoice, whose amounts are positive; a
     * correction is a 384 that names the invoice and whose quantities, hence amounts, are negative.
     */
    public const TYPE_CORRECTION = '384';

    /** The German note; Texts holds it in every language. */
    public const SMALL_BUSINESS_NOTE = 'Gemäß § 19 UStG wird keine Umsatzsteuer berechnet (Kleinunternehmerregelung).';

    /**
     * @param list<InvoiceLine> $lines
     * @param ?string $exemptionReason printed reason for lines with 0 % when not a small business
     * @param ?int $skontoBp cash discount (Skonto) in basis points (200 = 2 %) for payment within $skontoDays days of the issue date
     */
    public function __construct(
        public string $number,
        public DateTimeImmutable $issueDate,
        public DateTimeImmutable $deliveryDate,
        public DateTimeImmutable $dueDate,
        public Party $seller,
        public Party $buyer,
        public array $lines,
        public bool $smallBusiness,
        public string $iban,
        public ?string $bic = null,
        public string $type = self::TYPE_INVOICE,
        public ?string $exemptionReason = null,
        public ?string $note = null,
        public ?string $precedingNumber = null,
        public string $language = 'de',
        public ?int $skontoBp = null,
        public ?int $skontoDays = null,
    ) {
        if (!in_array($language, Texts::LANGUAGES, true)) {
            throw new InvalidArgumentException("Unknown language '$language'.");
        }
        if (!preg_match('/^[A-Z0-9][A-Z0-9-]{0,29}$/D', $number)) {
            throw new InvalidArgumentException('The invoice number may hold capital letters, digits and hyphens only.');
        }
        if ($lines === []) {
            throw new InvalidArgumentException('An invoice needs at least one line.');
        }
        if (!in_array($type, [self::TYPE_INVOICE, self::TYPE_CORRECTION], true)) {
            throw new InvalidArgumentException('Unknown invoice type.');
        }
        if ($type === self::TYPE_CORRECTION && $precedingNumber === null) {
            throw new InvalidArgumentException('A cancellation must name the invoice it cancels.');
        }
        if ($dueDate < $issueDate) {
            throw new InvalidArgumentException('The due date must not be before the issue date.');
        }
        if (($skontoBp === null) !== ($skontoDays === null)) {
            throw new InvalidArgumentException('Skonto needs both a percentage and a number of days.');
        }
        if ($skontoBp !== null && ($skontoBp < 1 || $skontoBp > 9999)) {
            throw new InvalidArgumentException('Skonto must be between 0.01 % and 99.99 %.');
        }
        if ($skontoDays !== null && ($skontoDays < 0 || $issueDate->add(new DateInterval("P{$skontoDays}D")) > $dueDate)) {
            throw new InvalidArgumentException('The Skonto period must end on or before the due date.');
        }
        if ($seller->taxNumber === null && $seller->vatId === null) {
            throw new InvalidArgumentException('The seller needs a tax number or a VAT id (§ 14 Abs. 4 Nr. 2 UStG).');
        }
        if ($seller->vatId === null && $seller->id === null) {
            throw new InvalidArgumentException('Without a VAT id the seller needs an identifier (EN 16931 BR-CO-26).');
        }
        if (!self::isValidIban($iban)) {
            throw new InvalidArgumentException('The IBAN is not valid.');
        }
        foreach ($lines as $line) {
            if (($line->quantityMilli < 0) !== ($type === self::TYPE_CORRECTION)) {
                throw new InvalidArgumentException('Quantities are negative in a correction and positive in an invoice.');
            }
            if ($smallBusiness && $line->vatRate !== 0) {
                throw new InvalidArgumentException('A small business must not charge VAT (§ 19 UStG, § 14c UStG).');
            }
            if (!$smallBusiness && $line->vatRate === 0 && ($exemptionReason === null || trim($exemptionReason) === '')) {
                throw new InvalidArgumentException('Lines without VAT need an exemption reason.');
            }
        }
    }

    /**
     * Whether every line names its own service period. Then the periods on the lines are the
     * time of supply (§ 14 Abs. 4 Nr. 6 UStG), and the document carries no single delivery
     * date: for a maintenance year billed in advance the last day would read as if the
     * service had already been given.
     */
    public function periodsOnAllLines(): bool
    {
        foreach ($this->lines as $line) {
            if (!$line->hasPeriod()) {
                return false;
            }
        }

        return true;
    }

    /**
     * The one service period all lines share, for the invoice period of the e-invoice (BG-14);
     * null if a line has none or the lines differ.
     *
     * @return array{DateTimeImmutable, DateTimeImmutable}|null
     */
    public function commonPeriod(): ?array
    {
        $period = null;
        foreach ($this->lines as $line) {
            if ($line->periodFrom === null || $line->periodTo === null) {
                return null;
            }
            if ($period === null) {
                $period = [$line->periodFrom, $line->periodTo];
            } elseif ($line->periodFrom != $period[0] || $line->periodTo != $period[1]) {
                return null;
            }
        }

        return $period;
    }

    /** Nothing to pay: an invoice of 0,00 € (e.g. a position given free of charge). */
    public function nothingDue(): bool
    {
        return $this->type === self::TYPE_INVOICE && $this->grossTotal() === 0;
    }

    /** Whether the invoice offers a cash discount (Skonto): only an invoice with something to pay. */
    public function hasSkonto(): bool
    {
        return $this->type === self::TYPE_INVOICE && $this->skontoBp !== null && $this->skontoDays !== null && !$this->nothingDue();
    }

    /** Last day of the Skonto period: issue date plus the Skonto days. */
    public function skontoDate(): DateTimeImmutable
    {
        return $this->issueDate->add(new DateInterval('P' . (int)$this->skontoDays . 'D'));
    }

    /** The Skonto on the gross amount, rounded half up to cents (same rule as app/shared/lib/paymentTerms.ts). */
    public function skontoCents(): int
    {
        return intdiv($this->grossTotal() * (int)$this->skontoBp + 5000, 10000);
    }

    /**
     * The Skonto as the German e-invoice convention writes it into the payment terms (BT-20,
     * XRechnung BR-DE-18): "#SKONTO#TAGE=7#PROZENT=2.00#" in capitals, without spaces, ending
     * with a line break. Receivers read it automatically; the days count from the issue date.
     */
    public function skontoTerm(): string
    {
        return sprintf("#SKONTO#TAGE=%d#PROZENT=%s#\n", (int)$this->skontoDays, number_format((int)$this->skontoBp / 100, 2, '.', ''));
    }

    /** EN 16931 VAT category code of a line. */
    public function categoryOf(InvoiceLine $line): string
    {
        return $line->vatRate === 0 ? 'E' : 'S';
    }

    /** Reason printed and written for exempt lines, in the invoice's language. */
    public function exemptionText(): string
    {
        return $this->smallBusiness ? $this->texts()->get('smallBusiness') : (string)$this->exemptionReason;
    }

    /** The words, numbers and dates of the customer's language (German or English). */
    public function texts(): Texts
    {
        return new Texts($this->language);
    }

    /**
     * VAT breakdown, one entry per category and rate, sorted by rate descending.
     *
     * @return list<array{category: string, rate: int, basis: int, tax: int}>
     */
    public function vatBreakdown(): array
    {
        $groups = [];
        foreach ($this->lines as $line) {
            $key = $this->categoryOf($line) . $line->vatRate;
            $groups[$key] ??= ['category' => $this->categoryOf($line), 'rate' => $line->vatRate, 'basis' => 0, 'tax' => 0];
            $groups[$key]['basis'] += $line->netCents();
        }
        foreach ($groups as &$group) {
            // EN 16931 BR-S-09: the tax of a group is computed on its basis, rounded to cents.
            $group['tax'] = InvoiceLine::divide($group['basis'] * $group['rate'], 100);
        }
        unset($group);
        usort($groups, static fn (array $a, array $b): int => $b['rate'] <=> $a['rate']);

        return $groups;
    }

    public function netTotal(): int
    {
        return array_sum(array_map(static fn (InvoiceLine $l): int => $l->netCents(), $this->lines));
    }

    public function taxTotal(): int
    {
        return array_sum(array_column($this->vatBreakdown(), 'tax'));
    }

    public function grossTotal(): int
    {
        return $this->netTotal() + $this->taxTotal();
    }

    /** ISO 13616 check (mod 97). */
    public static function isValidIban(string $iban): bool
    {
        $iban = strtoupper(str_replace(' ', '', $iban));
        if (!preg_match('/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/D', $iban)) {
            return false;
        }
        $digits = '';
        foreach (str_split(substr($iban, 4) . substr($iban, 0, 4)) as $char) {
            $digits .= ctype_digit($char) ? $char : (string)(ord($char) - 55);
        }
        $rest = 0;
        foreach (str_split($digits, 7) as $chunk) {
            $rest = (int)($rest . $chunk) % 97;
        }

        return $rest === 1;
    }
}
