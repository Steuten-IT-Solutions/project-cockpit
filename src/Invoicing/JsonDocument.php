<?php

declare(strict_types=1);

namespace Cockpit\Invoicing;

use DateTimeImmutable;
use InvalidArgumentException;

/**
 * The bridge to the Nuxt cockpit: it sends a document as JSON to bin/invoice.php, which
 * builds the Invoice from it here and returns PDF and XML. The field names are the
 * camelCase names of app/server/lib/erp/document.ts.
 */
final class JsonDocument
{
    /** What the PDF is: an e-invoice (PDF + XML), a draft preview, a quote or an order confirmation. */
    public const MODES = ['invoice', 'draft', 'quote', 'order'];

    /**
     * @param array<mixed> $data
     */
    public static function invoice(array $data): Invoice
    {
        // The cockpit stores cancellations and corrections as type 381 with positive amounts and
        // subtracts them in its reports; the document itself is a 384 with negative quantities.
        $type = self::optional($data, 'type') ?? Invoice::TYPE_INVOICE;
        $sign = 1;
        if ($type === '381') {
            $type = Invoice::TYPE_CORRECTION;
            $sign = -1;
        }
        $lines = [];
        foreach (self::list($data, 'lines') as $line) {
            $lines[] = new InvoiceLine(
                self::string($line, 'name'),
                $sign * self::int($line, 'quantityMilli'),
                self::string($line, 'unit'),
                self::int($line, 'unitPriceCents'),
                self::int($line, 'vatRate'),
                self::optional($line, 'description'),
                array_key_exists('discountBp', $line) ? self::int($line, 'discountBp') : 0,
                self::optional($line, 'periodFrom') === null ? null : self::date($line, 'periodFrom'),
                self::optional($line, 'periodTo') === null ? null : self::date($line, 'periodTo'),
                self::optional($line, 'discountReason'),
            );
        }
        $seller = self::party(self::map($data, 'seller'), true);

        return new Invoice(
            self::string($data, 'number'),
            self::date($data, 'issueDate'),
            self::date($data, 'deliveryDate'),
            self::date($data, 'dueDate'),
            $seller,
            self::party(self::map($data, 'buyer'), false),
            $lines,
            ($data['smallBusiness'] ?? null) === true,
            self::string($data, 'iban'),
            self::optional($data, 'bic'),
            $type,
            self::optional($data, 'exemptionReason'),
            self::optional($data, 'note'),
            self::optional($data, 'precedingNumber'),
            self::language($data),
            ($data['skontoBp'] ?? null) === null ? null : self::int($data, 'skontoBp'),
            ($data['skontoDays'] ?? null) === null ? null : self::int($data, 'skontoDays'),
        );
    }

    /**
     * PDF options for the mode: quotes and order confirmations get their own heading,
     * dates and closing text; drafts a watermark. A draft is mode "draft" (an invoice) or
     * any mode with "draft": true (a quote or order confirmation not issued yet).
     *
     * @param array<mixed> $data
     * @return array{logo?: array{data: string, type: string}, title?: string, meta?: array<string, string>, closing?: string, watermark?: string, remaining?: list<array{string, string, bool}>}
     */
    public static function options(array $data, Invoice $invoice): array
    {
        $options = [];
        $words = $invoice->texts();
        $logo = self::logo($data);
        if ($logo !== null) {
            $options['logo'] = $logo;
        }
        $mode = self::mode($data);
        if ($mode === 'draft' || ($data['draft'] ?? null) === true) {
            $options['watermark'] = $words->get('draft');
        }
        if (($data['correction'] ?? null) === true && $invoice->type === Invoice::TYPE_CORRECTION) {
            // A partial correction: the same e-invoice type 384 as a cancellation, but it
            // reduces the invoice instead of cancelling it.
            $options['title'] = $words->get('correction');
            $options['meta'] = [
                $words->get('number') => $invoice->number,
                $words->get('date') => $words->date($invoice->issueDate),
            ];
            if (!$invoice->periodsOnAllLines()) {
                $options['meta'][$words->get('deliveryDate')] = $words->date($invoice->deliveryDate);
            }
            $options['meta'][$words->get('corrects')] = (string)$invoice->precedingNumber;
            $options['closing'] = $words->get('correctionClosing', (string)$invoice->precedingNumber);
            // What the customer owes for the invoice in total from now on. Not called the open
            // amount: that depends on payments, which the document cannot know later.
            if (($data['previousGrossCents'] ?? null) !== null) {
                $previous = self::int($data, 'previousGrossCents');
                $options['remaining'] = [
                    [$words->get('previousAmount', (string)$invoice->precedingNumber), $words->money($previous), false],
                    [$words->get('newAmount'), $words->money($previous + $invoice->grossTotal()), true],
                ];
            }
        }
        if ($mode === 'quote') {
            $options['title'] = $words->get('quote');
            $options['meta'] = [
                $words->get('quoteNumber') => $invoice->number,
                $words->get('date') => $words->date($invoice->issueDate),
                $words->get('validUntil') => $words->date($invoice->dueDate),
            ];
            $options['closing'] = $words->get('quoteClosing', $words->date($invoice->dueDate));
        }
        if ($mode === 'order') {
            $options['title'] = $words->get('order');
            $options['meta'] = [
                $words->get('orderNumber') => $invoice->number,
                $words->get('date') => $words->date($invoice->issueDate),
                $words->get('deliveryUntil') => $words->date($invoice->deliveryDate),
            ];
            $options['closing'] = $words->get('orderClosing');
        }

        // The notice that the attached terms (AGB) apply, in a paragraph of its own so it is seen.
        if (isset($options['closing']) && ($mode === 'quote' || $mode === 'order') && self::optional($data, 'termsDate') !== null) {
            $options['closing'] .= "\n\n" . $words->get($mode === 'quote' ? 'quoteTerms' : 'orderTerms', $words->date(self::date($data, 'termsDate')));
        }
        // Private customers: the withdrawal notice is attached as well.
        if (isset($options['closing']) && ($mode === 'quote' || $mode === 'order') && ($data['withdrawal'] ?? null) === true) {
            $options['closing'] .= "\n\n" . $words->get('withdrawal');
        }

        return $options;
    }

    /**
     * The PDF of the terms (AGB): text, date, seller and optionally the logo.
     *
     * @param array<mixed> $data
     */
    public static function terms(array $data): string
    {
        $seller = self::party(self::map($data, 'seller'), true);

        return TermsPdf::render(
            self::string($data, 'text'),
            self::date($data, 'date'),
            $seller->name,
            $seller->separateOwner(),
            "{$seller->street}, {$seller->postcode} {$seller->city}",
            HybridInvoice::fontDir(),
            self::logo($data),
        );
    }

    /**
     * The PDF of the withdrawal notice for consumers: seller and optionally the logo and the
     * address of the online withdrawal function.
     *
     * @param array<mixed> $data
     */
    public static function withdrawal(array $data): string
    {
        return WithdrawalPdf::render(self::party(self::map($data, 'seller'), true), HybridInvoice::fontDir(), self::logo($data), self::optional($data, 'onlineUrl'));
    }

    /**
     * The PDF of what a customer signed on site, see SignaturePdf: title, seller, logo, facts
     * (label, value), signatures (heading, sentences, strokes, caption, and confirmed: true when
     * agreed by link, without a drawing) and the PDFs around the page
     * (before, after) as base64.
     *
     * @param array<mixed> $data
     */
    public static function signature(array $data): string
    {
        $signatures = [];
        foreach (self::list($data, 'signatures') as $item) {
            $strokes = [];
            foreach (self::list($item, 'strokes') as $stroke) {
                $points = [];
                foreach ($stroke as $point) {
                    if (!is_array($point) || !is_int($point[0] ?? null) || !is_int($point[1] ?? null)) {
                        throw new InvalidArgumentException('A point of a signature must be two integers.');
                    }
                    $points[] = [$point[0], $point[1]];
                }
                $strokes[] = $points;
            }
            $signatures[] = [
                'heading' => self::string($item, 'heading'),
                'sentences' => self::strings($item, 'sentences'),
                'strokes' => $strokes,
                'caption' => self::string($item, 'caption'),
                'confirmed' => ($item['confirmed'] ?? null) === true,
            ];
        }
        $files = static fn (string $key): array => array_map(static function (string $file): string {
            $bytes = base64_decode($file, true);

            return $bytes !== false ? $bytes : throw new InvalidArgumentException('An attached PDF is not valid base64.');
        }, self::strings($data, $key));

        return SignaturePdf::render(
            self::party(self::map($data, 'seller'), true),
            HybridInvoice::fontDir(),
            self::logo($data),
            self::string($data, 'title'),
            array_map(static fn (array $f): array => ['label' => self::string($f, 'label'), 'value' => self::string($f, 'value')], self::list($data, 'facts')),
            $signatures,
            $files('before'),
            $files('after'),
        );
    }

    /** @param array<mixed> $data */
    public static function mode(array $data): string
    {
        $mode = self::optional($data, 'mode') ?? 'invoice';
        if (!in_array($mode, self::MODES, true)) {
            throw new InvalidArgumentException("Unknown mode '$mode'.");
        }

        return $mode;
    }

    /**
     * @param array<mixed> $data
     * @return array{data: string, type: string}|null
     */
    private static function logo(array $data): ?array
    {
        $logo = $data['logo'] ?? null;
        if (!is_array($logo)) {
            return null;
        }
        $bytes = base64_decode(self::string($logo, 'data'), true);
        if ($bytes === false) {
            throw new InvalidArgumentException('The logo is not valid base64.');
        }

        return ['data' => $bytes, 'type' => self::string($logo, 'type')];
    }

    /**
     * The customer's language for all printed texts; documents without one are German.
     *
     * @param array<mixed> $data
     */
    private static function language(array $data): string
    {
        $language = self::optional($data, 'language') ?? 'de';
        if (!in_array($language, Texts::LANGUAGES, true)) {
            throw new InvalidArgumentException("Unknown language '$language'.");
        }

        return $language;
    }

    /** @param array<mixed> $data */
    private static function party(array $data, bool $seller): Party
    {
        $taxNumber = self::optional($data, 'taxNumber');
        $vatId = self::optional($data, 'vatId');

        return new Party(
            self::string($data, 'name'),
            self::string($data, 'street'),
            self::string($data, 'postcode'),
            self::string($data, 'city'),
            self::optional($data, 'country') ?? 'DE',
            $taxNumber,
            $vatId,
            self::optional($data, 'email'),
            self::optional($data, 'phone'),
            self::optional($data, 'contactName'),
            // EN 16931 BR-CO-26: without a VAT id the seller is identified by its tax number.
            $seller && $vatId === null ? $taxNumber : null,
            $seller ? null : self::optional($data, 'countryLine'),
            $seller ? self::optional($data, 'ownerName') : null,
        );
    }

    /**
     * @param array<mixed> $data
     * @return array<mixed>
     */
    private static function map(array $data, string $key): array
    {
        $value = $data[$key] ?? null;
        if (!is_array($value)) {
            throw new InvalidArgumentException("Field '$key' must be an object.");
        }

        return $value;
    }

    /**
     * @param array<mixed> $data
     * @return list<array<mixed>>
     */
    private static function list(array $data, string $key): array
    {
        $value = $data[$key] ?? null;
        if (!is_array($value) || !array_is_list($value)) {
            throw new InvalidArgumentException("Field '$key' must be a list.");
        }
        $items = [];
        foreach ($value as $item) {
            if (!is_array($item)) {
                throw new InvalidArgumentException("Entries of '$key' must be objects.");
            }
            $items[] = $item;
        }

        return $items;
    }

    /**
     * @param array<mixed> $data
     * @return list<string>
     */
    private static function strings(array $data, string $key): array
    {
        $value = $data[$key] ?? null;
        if (!is_array($value)) {
            throw new InvalidArgumentException("Field '$key' must be a list.");
        }
        $items = [];
        foreach ($value as $item) {
            if (!is_string($item)) {
                throw new InvalidArgumentException("Entries of '$key' must be strings.");
            }
            $items[] = $item;
        }

        return $items;
    }

    /** @param array<mixed> $data */
    private static function string(array $data, string $key): string
    {
        $value = $data[$key] ?? null;
        if (!is_string($value)) {
            throw new InvalidArgumentException("Field '$key' must be a string.");
        }

        return $value;
    }

    /** @param array<mixed> $data */
    private static function optional(array $data, string $key): ?string
    {
        $value = $data[$key] ?? null;
        if ($value === null || $value === '') {
            return null;
        }
        if (!is_string($value)) {
            throw new InvalidArgumentException("Field '$key' must be a string.");
        }

        return $value;
    }

    /** @param array<mixed> $data */
    private static function int(array $data, string $key): int
    {
        $value = $data[$key] ?? null;
        if (!is_int($value)) {
            throw new InvalidArgumentException("Field '$key' must be an integer.");
        }

        return $value;
    }

    /** @param array<mixed> $data */
    private static function date(array $data, string $key): DateTimeImmutable
    {
        $value = self::string($data, $key);
        $date = DateTimeImmutable::createFromFormat('!Y-m-d', $value);
        if ($date === false || $date->format('Y-m-d') !== $value) {
            throw new InvalidArgumentException("Field '$key' must be a date YYYY-MM-DD.");
        }

        return $date;
    }
}
