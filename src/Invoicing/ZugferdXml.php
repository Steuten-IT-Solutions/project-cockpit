<?php

declare(strict_types=1);

namespace Cockpit\Invoicing;

use horstoeko\zugferd\ZugferdDocumentBuilder;
use horstoeko\zugferd\ZugferdProfiles;

/**
 * Writes an invoice as Factur-X/ZUGFeRD CII XML in the EN 16931 profile
 * (BMF 15.10.2024, Rz. 25 and 30: MINIMUM and BASIC-WL are not e-invoices).
 */
final class ZugferdXml
{
    public static function builder(Invoice $invoice): ZugferdDocumentBuilder
    {
        $b = ZugferdDocumentBuilder::createNew(ZugferdProfiles::PROFILE_EN16931);
        $b->setDocumentInformation($invoice->number, $invoice->type, $invoice->issueDate, 'EUR');
        if ($invoice->note !== null && trim($invoice->note) !== '') {
            $b->addDocumentNote($invoice->note);
        }
        if ($invoice->smallBusiness) {
            $b->addDocumentNote($invoice->exemptionText());
        }
        if ($invoice->precedingNumber !== null) {
            $b->setDocumentInvoiceReferencedDocument($invoice->precedingNumber);
        }

        $seller = $invoice->seller;
        // BT-27 is the seller's legal name. For a sole proprietorship that is the owner's own name;
        // the business name then goes to BT-28 (trading name), so the buyer still sees both.
        $owner = $seller->separateOwner();
        $b->setDocumentSeller($owner ?? $seller->name, $seller->id);
        if ($owner !== null) {
            $b->setDocumentSellerLegalOrganisation(null, null, $seller->name);
        }
        if ($seller->taxNumber !== null) {
            $b->addDocumentSellerTaxNumber($seller->taxNumber);
        }
        if ($seller->vatId !== null) {
            $b->addDocumentSellerVATRegistrationNumber($seller->vatId);
        }
        $b->setDocumentSellerAddress($seller->street, null, null, $seller->postcode, $seller->city, $seller->country);
        if ($seller->email !== null || $seller->phone !== null) {
            $b->setDocumentSellerContact($seller->contactName ?? $seller->name, null, $seller->phone, null, $seller->email);
        }
        if ($seller->email !== null) {
            $b->setDocumentSellerCommunication('EM', $seller->email);
        }

        $buyer = $invoice->buyer;
        $b->setDocumentBuyer($buyer->name);
        if ($buyer->vatId !== null) {
            $b->addDocumentBuyerVATRegistrationNumber($buyer->vatId);
        }
        $b->setDocumentBuyerAddress($buyer->street, null, null, $buyer->postcode, $buyer->city, $buyer->country);
        // BT-56: the buyer's contact person, so the invoice reaches the right desk.
        if ($buyer->contactName !== null && trim($buyer->contactName) !== '') {
            $b->setDocumentBuyerContact($buyer->contactName, null, null, null, null);
        }
        if ($buyer->email !== null) {
            $b->setDocumentBuyerCommunication('EM', $buyer->email);
        }

        // The time of supply: the delivery date (BT-72), or the service periods of the lines
        // (BG-26), with the invoice period (BG-14) when all lines share one.
        if (!$invoice->periodsOnAllLines()) {
            $b->setDocumentSupplyChainEvent($invoice->deliveryDate);
        } else {
            // Without BT-72 the delivery block (ram:ApplicableHeaderTradeDelivery) would be an
            // empty element, which the CII schema requires but validators flag (Peppol rule
            // PEPPOL-EN16931-R008, "no empty elements"). The buyer receives the service, so the
            // buyer is named as the deliver-to party (BG-13 with BT-70 and address BG-15).
            $b->setDocumentShipTo($buyer->name);
            $b->setDocumentShipToAddress($buyer->street, null, null, $buyer->postcode, $buyer->city, $buyer->country);
        }
        $period = $invoice->commonPeriod();
        if ($period !== null) {
            $b->setDocumentBillingPeriod($period[0], $period[1], null);
        }
        if ($invoice->type === Invoice::TYPE_INVOICE) {
            $b->addDocumentPaymentMeanToCreditTransfer(strtoupper(str_replace(' ', '', $invoice->iban)), $seller->name, null, $invoice->bic, $invoice->number);
            if ($invoice->nothingDue()) {
                $b->addDocumentPaymentTerm($invoice->texts()->get('noPayment'));
            } else {
                // With Skonto: the readable sentence, then the machine-readable Skonto line.
                $b->addDocumentPaymentTerm($invoice->hasSkonto()
                    ? $invoice->texts()->get('paymentTerm', $invoice->texts()->date($invoice->dueDate)) . "\n" . $invoice->skontoTerm()
                    : $invoice->texts()->get('paymentTerm', $invoice->texts()->date($invoice->dueDate)), $invoice->dueDate);
            }
        }

        foreach ($invoice->vatBreakdown() as $group) {
            $exempt = $group['category'] === 'E';
            $b->addDocumentTax(
                $group['category'],
                'VAT',
                self::eur($group['basis']),
                self::eur($group['tax']),
                (float)$group['rate'],
                $exempt ? $invoice->exemptionText() : null,
            );
        }

        foreach ($invoice->lines as $i => $line) {
            $b->addNewPosition((string)($i + 1));
            $b->setDocumentPositionProductDetails($line->name, $line->description);
            $b->setDocumentPositionNetPrice(self::eur($line->unitPriceCents));
            $b->setDocumentPositionQuantity($line->quantityMilli / 1000, $line->unit);
            $b->addDocumentPositionTax($invoice->categoryOf($line), 'VAT', (float)$line->vatRate);
            if ($line->periodFrom !== null && $line->periodTo !== null) {
                $b->setDocumentPositionBillingPeriod($line->periodFrom, $line->periodTo);
            }
            if ($line->discountBp > 0) {
                // Line allowance (BG-27): reason code 95 is "Discount" in UNTDID 5189; the
                // reason text (BT-139) is the user's own reason, else the generic word.
                $b->addDocumentPositionAllowanceCharge(
                    self::eur($line->discountCents()),
                    false,
                    $line->discountBp / 100,
                    self::eur($line->amountBeforeDiscountCents()),
                    '95',
                    $line->discountReasonText() ?? $invoice->texts()->get('discountReason'),
                );
            }
            $b->setDocumentPositionLineSummation(self::eur($line->netCents()));
        }

        $net = self::eur($invoice->netTotal());
        $b->setDocumentSummation(
            self::eur($invoice->grossTotal()),
            self::eur($invoice->grossTotal()),
            $net,
            0.0,
            0.0,
            $net,
            self::eur($invoice->taxTotal()),
        );

        return $b;
    }

    public static function xml(Invoice $invoice): string
    {
        return self::builder($invoice)->getContent();
    }

    private static function eur(int $cents): float
    {
        return $cents / 100;
    }
}
