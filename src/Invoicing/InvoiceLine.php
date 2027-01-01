<?php

declare(strict_types=1);

namespace Cockpit\Invoicing;

use DateTimeImmutable;
use InvalidArgumentException;

/**
 * One position of an invoice. Quantities are stored in thousandths so that
 * 1.5 hours is 1500; prices and amounts are whole cents.
 */
final readonly class InvoiceLine
{
    /** UN/ECE Recommendation 20 unit codes the cockpit offers, with German labels. */
    public const UNITS = ['C62' => 'Stück', 'HUR' => 'Std.', 'DAY' => 'Tag(e)', 'MON' => 'Monat(e)', 'LS' => 'pauschal'];

    /**
     * @param int $quantityMilli negative in a cancellation or correction, which makes the amounts negative (the price never is, EN 16931 BR-27)
     * @param int $vatRate percent, e.g. 19 or 7; 0 for small-business or exempt lines
     * @param int $discountBp discount on the line in hundredths of a percent (1000 = 10 %)
     * @param ?DateTimeImmutable $periodFrom first day of the line's service period (BG-26), e.g. of a maintenance year
     * @param ?DateTimeImmutable $periodTo last day of that period; both or neither are given
     * @param ?string $discountReason why the discount is given (BT-139), ignored without a discount
     */
    public function __construct(
        public string $name,
        public int $quantityMilli,
        public string $unit,
        public int $unitPriceCents,
        public int $vatRate = 0,
        public ?string $description = null,
        public int $discountBp = 0,
        public ?DateTimeImmutable $periodFrom = null,
        public ?DateTimeImmutable $periodTo = null,
        public ?string $discountReason = null,
    ) {
        if (trim($name) === '') {
            throw new InvalidArgumentException('A line needs a name.');
        }
        if ($quantityMilli === 0) {
            throw new InvalidArgumentException('The quantity must not be zero.');
        }
        if (!isset(self::UNITS[$unit])) {
            throw new InvalidArgumentException("Unknown unit '$unit'.");
        }
        if ($unitPriceCents < 0) {
            throw new InvalidArgumentException('The unit price must not be negative.');
        }
        if (!in_array($vatRate, [0, 7, 19], true)) {
            throw new InvalidArgumentException('Only 0, 7 and 19 percent are supported.');
        }
        if ($discountBp < 0 || $discountBp > 10000) {
            throw new InvalidArgumentException('The discount must be between 0 and 100 percent.');
        }
        if (($periodFrom === null) !== ($periodTo === null)) {
            throw new InvalidArgumentException('A service period needs a first and a last day.');
        }
        if ($periodFrom !== null && $periodTo !== null && $periodTo < $periodFrom) {
            throw new InvalidArgumentException('The service period must not end before it starts.');
        }
    }

    /** The reason of the discount if there is a discount and a reason, else null. */
    public function discountReasonText(): ?string
    {
        $reason = trim($this->discountReason ?? '');

        return $this->discountBp > 0 && $reason !== '' ? $reason : null;
    }

    public function hasPeriod(): bool
    {
        return $this->periodFrom !== null && $this->periodTo !== null;
    }

    /** Divides and rounds half away from zero, so that a correction is the exact mirror of its invoice. */
    public static function divide(int $value, int $by): int
    {
        return ($value < 0 ? -1 : 1) * intdiv(abs($value) + intdiv($by, 2), $by);
    }

    /** Quantity times price in cents, rounded half up, before the discount. */
    public function amountBeforeDiscountCents(): int
    {
        return self::divide($this->quantityMilli * $this->unitPriceCents, 1000);
    }

    /** The discount in cents, rounded half up (EN 16931 line allowance, BT-136). */
    public function discountCents(): int
    {
        return self::divide($this->amountBeforeDiscountCents() * $this->discountBp, 10000);
    }

    /** Net amount of the line in cents after the discount (BT-131). */
    public function netCents(): int
    {
        return $this->amountBeforeDiscountCents() - $this->discountCents();
    }
}
