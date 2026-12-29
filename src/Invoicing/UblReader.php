<?php

declare(strict_types=1);

namespace Cockpit\Invoicing;

use DOMDocument;
use DOMElement;
use DOMNode;
use DOMXPath;
use InvalidArgumentException;

/**
 * Reads an incoming e-invoice in UBL syntax, the second XML syntax EN 16931 allows besides
 * CII: XRechnung (UBL) and Peppol BIS Billing, as an Invoice or a CreditNote. The library
 * horstoeko/zugferd reads only CII. Returns the same fields as IncomingReader::read().
 *
 * @phpstan-import-type Fields from IncomingReader
 */
final class UblReader
{
    private const NS = 'urn:oasis:names:specification:ubl:schema:xsd:';
    /** The envelope Peppol sends documents in; the invoice is its child element. */
    private const ENVELOPE = 'http://www.unece.org/cefact/namespaces/StandardBusinessDocumentHeader';

    private function __construct(private readonly DOMXPath $xpath, private readonly DOMElement $root)
    {
    }

    /**
     * The fields of a UBL invoice; null if the XML is something else (e.g. CII).
     *
     * @return Fields|null
     */
    public static function read(string $xml): ?array
    {
        $document = new DOMDocument();
        // No network access. Entities are never needed in an invoice, so a DOCTYPE is refused.
        $previous = libxml_use_internal_errors(true);
        $loaded = $xml !== '' && $document->loadXML($xml, LIBXML_NONET);
        libxml_clear_errors();
        libxml_use_internal_errors($previous);
        if (!$loaded || $document->doctype !== null) {
            return null;
        }
        $root = $document->documentElement;
        if ($root !== null && $root->namespaceURI === self::ENVELOPE) {
            foreach ($root->childNodes as $child) {
                if ($child instanceof DOMElement && self::isInvoice($child)) {
                    $root = $child;
                    break;
                }
            }
        }
        if ($root === null || !self::isInvoice($root)) {
            return null;
        }
        $xpath = new DOMXPath($document);
        $xpath->registerNamespace('cac', self::NS . 'CommonAggregateComponents-2');
        $xpath->registerNamespace('cbc', self::NS . 'CommonBasicComponents-2');

        return (new self($xpath, $root))->fields();
    }

    private static function isInvoice(DOMElement $element): bool
    {
        return in_array($element->localName, ['Invoice', 'CreditNote'], true) && $element->namespaceURI === self::NS . $element->localName . '-2';
    }

    /** @return Fields */
    private function fields(): array
    {
        $credit = $this->root->localName === 'CreditNote';
        $currency = $this->text('cbc:DocumentCurrencyCode') ?? 'EUR';
        $gross = $this->cents('cac:LegalMonetaryTotal/cbc:TaxInclusiveAmount');
        $net = $this->cents('cac:LegalMonetaryTotal/cbc:TaxExclusiveAmount');
        if ($gross === null || $net === null) {
            throw new InvalidArgumentException('The UBL invoice has no totals.');
        }

        // A second TaxTotal may repeat the tax in the seller's accounting currency (BT-111).
        $taxTotal = null;
        foreach ($this->nodes('cac:TaxTotal') as $node) {
            if ($this->text('cbc:TaxAmount/@currencyID', $node) === $currency) {
                $taxTotal = $node;
                break;
            }
        }
        $taxes = [];
        foreach ($taxTotal === null ? [] : $this->nodes('cac:TaxSubtotal', $taxTotal) as $node) {
            $taxes[] = [
                'category' => $this->text('cac:TaxCategory/cbc:ID', $node) ?? '',
                'rate' => (float)$this->text('cac:TaxCategory/cbc:Percent', $node),
                'basisCents' => $this->cents('cbc:TaxableAmount', $node) ?? 0,
                'taxCents' => $this->cents('cbc:TaxAmount', $node) ?? 0,
            ];
        }

        $lines = [];
        foreach ($this->nodes($credit ? 'cac:CreditNoteLine' : 'cac:InvoiceLine') as $node) {
            $quantity = $credit ? 'cbc:CreditedQuantity' : 'cbc:InvoicedQuantity';
            $lines[] = [
                'name' => $this->text('cac:Item/cbc:Name', $node) ?? '',
                'quantity' => (float)$this->text($quantity, $node),
                'unit' => $this->text($quantity . '/@unitCode', $node) ?? '',
                'netCents' => $this->cents('cbc:LineExtensionAmount', $node) ?? 0,
                'vatRate' => (float)$this->text('cac:Item/cac:ClassifiedTaxCategory/cbc:Percent', $node),
            ];
        }

        $seller = 'cac:AccountingSupplierParty/cac:Party/';
        $address = $seller . 'cac:PostalAddress/';

        return [
            'format' => 'ubl-xml',
            'number' => $this->text('cbc:ID') ?? '',
            // UBL marks a credit note by its root element; the cockpit knows it by code 381.
            'typeCode' => $credit ? '381' : ($this->text('cbc:InvoiceTypeCode') ?? '380'),
            'issueDate' => $this->day('cbc:IssueDate'),
            // A credit note has no DueDate of its own (BT-9 is in the payment means).
            'dueDate' => $this->day('cbc:DueDate') ?? $this->day('cac:PaymentMeans/cbc:PaymentDueDate'),
            'deliveryDate' => $this->day('cac:Delivery/cbc:ActualDeliveryDate'),
            'currency' => $currency,
            'supplier' => [
                // The legal name (BT-27) before the trading name (BT-28).
                'name' => $this->text($seller . 'cac:PartyLegalEntity/cbc:RegistrationName') ?? $this->text($seller . 'cac:PartyName/cbc:Name') ?? '',
                'vatId' => $this->text($seller . 'cac:PartyTaxScheme[normalize-space(cac:TaxScheme/cbc:ID)="VAT"]/cbc:CompanyID'),
                'taxNumber' => $this->text($seller . 'cac:PartyTaxScheme[normalize-space(cac:TaxScheme/cbc:ID)!="VAT"]/cbc:CompanyID'),
                'street' => $this->text($address . 'cbc:StreetName'),
                'postcode' => $this->text($address . 'cbc:PostalZone'),
                'city' => $this->text($address . 'cbc:CityName'),
                'country' => $this->text($address . 'cac:Country/cbc:IdentificationCode'),
                'email' => $this->text($seller . 'cac:Contact/cbc:ElectronicMail'),
            ],
            'iban' => $this->iban(),
            'netCents' => $net,
            'taxCents' => $taxTotal === null ? 0 : ($this->cents('cbc:TaxAmount', $taxTotal) ?? 0),
            'grossCents' => $gross,
            'dueCents' => $this->cents('cac:LegalMonetaryTotal/cbc:PayableAmount') ?? $gross,
            'lines' => $lines,
            'taxes' => $taxes,
        ];
    }

    /** The account to pay to. The payer's own account of a direct debit is not read, nor an account number that is no IBAN. */
    private function iban(): ?string
    {
        foreach ($this->nodes('cac:PaymentMeans/cac:PayeeFinancialAccount/cbc:ID') as $node) {
            $iban = strtoupper((string)preg_replace('/\s+/', '', $node->textContent));
            if (preg_match('/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/', $iban) === 1) {
                return $iban;
            }
        }

        return null;
    }

    /** @return list<DOMNode> */
    private function nodes(string $path, ?DOMNode $from = null): array
    {
        $found = $this->xpath->query($path, $from ?? $this->root);

        $nodes = [];
        foreach ($found === false ? [] : $found as $node) {
            if ($node instanceof DOMNode) {
                $nodes[] = $node;
            }
        }

        return $nodes;
    }

    private function text(string $path, ?DOMNode $from = null): ?string
    {
        $text = trim(($this->nodes($path, $from)[0] ?? null)->textContent ?? '');

        return $text === '' ? null : $text;
    }

    private function cents(string $path, ?DOMNode $from = null): ?int
    {
        $text = $this->text($path, $from);
        if ($text === null) {
            return null;
        }
        if (!is_numeric($text)) {
            throw new InvalidArgumentException('The UBL invoice contains an invalid amount.');
        }

        return (int)round((float)$text * 100);
    }

    /** A date as YYYY-MM-DD; UBL allows a time zone after it. */
    private function day(string $path): ?string
    {
        if (preg_match('/^(\d{4})-(\d{2})-(\d{2})/', $this->text($path) ?? '', $m) !== 1 || !checkdate((int)$m[2], (int)$m[3], (int)$m[1])) {
            return null;
        }

        return $m[0];
    }
}
