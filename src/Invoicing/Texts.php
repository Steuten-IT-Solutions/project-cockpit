<?php

declare(strict_types=1);

namespace Cockpit\Invoicing;

use DateTimeImmutable;
use InvalidArgumentException;

/**
 * Everything a customer reads on a document (PDF and the free texts in the XML), in the
 * customer's language: German (default) or English. Numbers, amounts and dates follow
 * the language too: "1.234,50 €" and "29.11.2026" in German, "€1,234.50" and
 * "29 Nov 2026" in English (the month as a word, so day and month cannot be swapped).
 * The English names follow international usage: "Cancellation invoice" for the
 * Stornorechnung and "Credit note" for the Rechnungskorrektur (a partial credit).
 */
final readonly class Texts
{
    public const LANGUAGES = ['de', 'en'];

    /** @var array<string, array<string, string>> */
    private const WORDS = [
        'de' => [
            'invoice' => 'Rechnung',
            'cancellation' => 'Stornorechnung',
            'correction' => 'Rechnungskorrektur',
            'quote' => 'Angebot',
            'order' => 'Auftragsbestätigung',
            'draft' => 'ENTWURF',
            'invoiceNumber' => 'Rechnungsnummer',
            'invoiceDate' => 'Rechnungsdatum',
            'deliveryDate' => 'Leistungsdatum',
            'dueDate' => 'Fällig am',
            'cancels' => 'Storniert',
            'number' => 'Nummer',
            'date' => 'Datum',
            'corrects' => 'Korrektur zu',
            'quoteNumber' => 'Angebotsnummer',
            'validUntil' => 'Gültig bis',
            'orderNumber' => 'Auftragsnummer',
            'deliveryUntil' => 'Leistung bis',
            'position' => 'Pos.',
            'description' => 'Bezeichnung',
            'quantity' => 'Menge',
            'unitPrice' => 'Einzelpreis',
            'vat' => 'USt',
            'amount' => 'Betrag',
            'discount' => 'abzüglich %s Rabatt',
            'discountWithReason' => 'abzüglich %s Rabatt (%s)',
            'netTotal' => 'Summe netto',
            'vatOn' => 'Umsatzsteuer %s auf %s',
            'exemptOn' => 'Steuerfrei auf %s',
            'total' => 'Gesamtbetrag',
            'payBy' => 'Zahlbar ohne Abzug bis zum %s unter Angabe der Rechnungsnummer auf das unten genannte Konto.',
            'payBySkonto' => 'Zahlbar bis zum %s mit %s Skonto (Zahlbetrag %s) oder bis zum %s ohne Abzug, jeweils unter Angabe der Rechnungsnummer auf das unten genannte Konto.',
            'noPayment' => 'Es ist keine Zahlung fällig.',
            'servicePeriod' => 'Leistungszeitraum %s – %s',
            'serviceOn' => 'Leistung am %s',
            'correctionTotal' => 'Gesamtbetrag der Korrektur',
            'previousAmount' => 'Bisheriger Betrag der Rechnung %s',
            'newAmount' => 'Neuer Rechnungsbetrag',
            'cancellationClosing' => 'Diese Stornorechnung hebt die Rechnung %s vollständig auf.',
            'correctionClosing' => 'Diese Rechnungskorrektur mindert den Betrag der Rechnung %s um die oben aufgeführten Positionen. Bereits gezahlte Beträge erstatten wir oder verrechnen sie.',
            'quoteClosing' => 'Dieses Angebot gilt bis zum %s. Wir freuen uns auf Ihren Auftrag.',
            'orderClosing' => 'Vielen Dank für Ihren Auftrag. Die Rechnung folgt nach Erbringung der Leistung.',
            'quoteTerms' => 'Es gelten unsere beigefügten Allgemeinen Geschäftsbedingungen (Stand: %s). Mit der Annahme dieses Angebots erklären Sie sich mit ihnen einverstanden.',
            'orderTerms' => 'Es gelten unsere beigefügten Allgemeinen Geschäftsbedingungen (Stand: %s).',
            'withdrawal' => 'Die Belehrung über Ihr Widerrufsrecht als Verbraucher ist beigefügt.',
            'terms' => 'Allgemeine Geschäftsbedingungen',
            'termsVersion' => 'Stand: %s',
            'owner' => 'Inhaber %s',
            'taxNumber' => 'Steuernummer %s',
            'vatId' => 'USt-IdNr. %s',
            'paymentTerm' => 'Zahlbar ohne Abzug bis %s.',
            'discountReason' => 'Rabatt',
            'smallBusiness' => 'Gemäß § 19 UStG wird keine Umsatzsteuer berechnet (Kleinunternehmerregelung).',
        ],
        'en' => [
            'invoice' => 'Invoice',
            'cancellation' => 'Cancellation invoice',
            'correction' => 'Credit note',
            'quote' => 'Quotation',
            'order' => 'Order confirmation',
            'draft' => 'DRAFT',
            'invoiceNumber' => 'Invoice no.',
            'invoiceDate' => 'Invoice date',
            'deliveryDate' => 'Date of supply',
            'dueDate' => 'Due date',
            'cancels' => 'Cancels',
            'number' => 'Number',
            'date' => 'Date',
            'corrects' => 'Corrects',
            'quoteNumber' => 'Quotation no.',
            'validUntil' => 'Valid until',
            'orderNumber' => 'Order no.',
            'deliveryUntil' => 'Delivery by',
            'position' => 'Item',
            'description' => 'Description',
            'quantity' => 'Quantity',
            'unitPrice' => 'Unit price',
            'vat' => 'VAT',
            'amount' => 'Amount',
            'discount' => 'less %s discount',
            'discountWithReason' => 'less %s discount (%s)',
            'netTotal' => 'Net total',
            'vatOn' => 'VAT %s on %s',
            'exemptOn' => 'VAT exempt on %s',
            'total' => 'Total',
            'payBy' => 'Please pay the full amount without deduction by %s to the account below, quoting the invoice number.',
            'payBySkonto' => 'Please pay by %s less %s cash discount (amount payable %s) or the full amount without deduction by %s to the account below, quoting the invoice number.',
            'noPayment' => 'No payment is due.',
            'servicePeriod' => 'Service period %s – %s',
            'serviceOn' => 'Service on %s',
            'correctionTotal' => 'Total credited',
            'previousAmount' => 'Previous amount of invoice %s',
            'newAmount' => 'New invoice amount',
            'cancellationClosing' => 'This cancellation invoice cancels invoice %s in full.',
            'correctionClosing' => 'This credit note reduces the amount of invoice %s by the items listed above. Amounts already paid will be refunded or offset.',
            'quoteClosing' => 'This quotation is valid until %s. We look forward to receiving your order.',
            'orderClosing' => 'Thank you for your order. The invoice will follow once the service has been provided.',
            // The terms themselves exist in German only.
            'quoteTerms' => 'Our enclosed General Terms and Conditions (in German, as of %s) apply. By accepting this quotation you agree to them.',
            'orderTerms' => 'Our enclosed General Terms and Conditions (in German, as of %s) apply.',
            'withdrawal' => 'Information on your right of withdrawal as a consumer is enclosed (in German).',
            'terms' => 'General Terms and Conditions',
            'termsVersion' => 'As of %s',
            'owner' => 'Proprietor %s',
            'taxNumber' => 'Tax number %s',
            'vatId' => 'VAT ID %s',
            'paymentTerm' => 'Payable without deduction by %s.',
            'discountReason' => 'Discount',
            // § 19 UStG named as such, so a German tax office recognises the exemption.
            'smallBusiness' => "No VAT is charged under the small business scheme pursuant to Section 19 of the German VAT Act (§\u{00A0}19\u{00A0}UStG).",
        ],
    ];

    /** Units (UN/ECE Recommendation 20) as printed, see InvoiceLine::UNITS. */
    private const UNITS = [
        'de' => InvoiceLine::UNITS,
        'en' => ['C62' => 'pc(s)', 'HUR' => 'h', 'DAY' => 'day(s)', 'MON' => 'month(s)', 'LS' => 'flat rate'],
    ];

    public function __construct(public string $language = 'de')
    {
        if (!in_array($language, self::LANGUAGES, true)) {
            throw new InvalidArgumentException("Unknown language '$language'.");
        }
    }

    /** The text for a key, with %s filled from $values in order. */
    public function get(string $key, string ...$values): string
    {
        $text = self::WORDS[$this->language][$key] ?? throw new InvalidArgumentException("Unknown text '$key'.");

        return $values === [] ? $text : sprintf($text, ...$values);
    }

    public function unit(string $code): string
    {
        return self::UNITS[$this->language][$code] ?? $code;
    }

    public function date(DateTimeImmutable $date): string
    {
        // 'M' is always the English abbreviation in PHP, independent of the locale.
        return $date->format($this->language === 'en' ? 'j M Y' : 'd.m.Y');
    }

    /** "1.234,50 €" or "€1,234.50"; a no-break space keeps the German amount and sign together. */
    public function money(int $cents): string
    {
        $sign = $cents < 0 ? '-' : '';
        if ($this->language === 'en') {
            return $sign . "\u{20AC}" . number_format(abs($cents) / 100, 2, '.', ',');
        }

        return $sign . number_format(abs($cents) / 100, 2, ',', '.') . "\u{00A0}€";
    }

    /** 1000 → "10 %" / "10%", 1250 → "12,5 %" / "12.5%" (hundredths of a percent). */
    public function percent(int $basisPoints): string
    {
        $point = $this->language === 'en' ? '.' : ',';
        $text = rtrim(rtrim(number_format($basisPoints / 100, 2, $point, ''), '0'), $point);

        return $this->language === 'en' ? $text . '%' : $text . "\u{00A0}%";
    }

    /** "1", "1,5", "1.000" / "1", "1.5", "1,000" from thousandths. */
    public function quantity(int $milli): string
    {
        $text = $this->language === 'en' ? number_format($milli / 1000, 3, '.', ',') : number_format($milli / 1000, 3, ',', '.');
        $point = $this->language === 'en' ? '.' : ',';

        return rtrim(rtrim($text, '0'), $point);
    }
}
