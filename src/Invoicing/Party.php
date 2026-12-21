<?php

declare(strict_types=1);

namespace Cockpit\Invoicing;

use InvalidArgumentException;

/**
 * Seller or buyer of an invoice, as it is frozen into the invoice.
 */
final readonly class Party
{
    /**
     * @param string $country ISO 3166-1 alpha-2 code, e.g. "DE"
     * @param ?string $taxNumber German Steuernummer (BT-32 for the seller)
     * @param ?string $vatId USt-IdNr. (BT-31 / BT-48)
     * @param ?string $id Party identifier without scheme (BT-29 for the seller, BT-46 for the buyer).
     *                    EN 16931 rule BR-CO-26 needs BT-29 when the seller has no VAT id.
     * @param ?string $countryLine Country printed below the address (only for a buyer abroad, e.g.
     *                    "ÖSTERREICH"); the app computes it, since PHP on the server has no intl.
     * @param ?string $ownerName Seller only: the owner's first and last name when the seller is a sole
     *                    proprietorship trading under a business name (§ 14 Abs. 4 Nr. 1 UStG needs the
     *                    full name of the supplier, which for a person is the person's name).
     */
    public function __construct(
        public string $name,
        public string $street,
        public string $postcode,
        public string $city,
        public string $country = 'DE',
        public ?string $taxNumber = null,
        public ?string $vatId = null,
        public ?string $email = null,
        public ?string $phone = null,
        public ?string $contactName = null,
        public ?string $id = null,
        public ?string $countryLine = null,
        public ?string $ownerName = null,
    ) {
        foreach (['name' => $name, 'street' => $street, 'postcode' => $postcode, 'city' => $city] as $field => $value) {
            if (trim($value) === '') {
                throw new InvalidArgumentException("Party field '$field' must not be empty.");
            }
        }
        if (!preg_match('/^[A-Z]{2}$/D', $country)) {
            throw new InvalidArgumentException('Country must be an ISO 3166-1 alpha-2 code.');
        }
    }

    /**
     * The owner's name if it is not already the party's name, otherwise null: a sole proprietor
     * trading under their own name needs no second line.
     */
    public function separateOwner(): ?string
    {
        $owner = trim($this->ownerName ?? '');

        return $owner !== '' && $owner !== trim($this->name) ? $owner : null;
    }
}
