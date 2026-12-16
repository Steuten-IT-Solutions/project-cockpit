-- Fixed assets (Anlagenverzeichnis) and their depreciation (AfA), see app/shared/lib/assets.ts.
-- An asset is something bought for the business that is used for longer than a year and is
-- written off over time (or at once as a GWG) instead of counting as an expense when paid.
--
-- kind: tangible (bewegliches Wirtschaftsgut, e.g. a laptop) or intangible (e.g. software).
-- origin: purchase (bought by the business) or contribution (Einlage: brought in from private
--   property, e.g. a monitor bought before the business started; cost_cents is then its value).
-- incoming_invoice_id: the invoice it was bought with; several assets may come from one invoice.
--   The capitalized amount then no longer counts as a direct expense of that invoice.
-- acquired_on: the day it was delivered (Anschaffung), from which depreciation runs.
-- cost_cents: the acquisition cost that is written off; for a small business (§ 19 UStG) with
--   the VAT, which it cannot deduct (§ 9b Abs. 1 EStG).
-- net_cents: the cost without VAT; it decides the GWG and pool limits (R 9b Abs. 2 EStR).
-- method: gwg (§ 6 Abs. 2 EStG, up to 800 € net, at once), pool (Sammelposten, § 6 Abs. 2a,
--   over 250 up to 1.000 € net, a fifth per year), linear (§ 7 Abs. 1, by month), digital
--   (computer hardware and software, one year, in full in the year of acquisition, BMF
--   22.02.2022) or declining (§ 7 Abs. 2, at most three times linear and 30 %, bought from
--   07/2025 to 12/2027).
-- useful_life_months: for linear and declining (from the official AfA tables).
-- private_share_bp: private use in basis points (0 to 9000); that share of the year's
--   depreciation is a private withdrawal (Nutzungsentnahme).
-- disposed_on / disposal_kind (sold, scrapped, withdrawn) / proceeds_cents: when and how it
--   left the business and what it brought (for withdrawn: its value then, Teilwert).
CREATE TABLE fixed_assets (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    name VARCHAR(150) NOT NULL,
    kind VARCHAR(12) NOT NULL,
    origin VARCHAR(12) NOT NULL,
    incoming_invoice_id INT UNSIGNED NULL,
    acquired_on DATE NOT NULL,
    cost_cents INT NOT NULL,
    net_cents INT NOT NULL,
    method VARCHAR(12) NOT NULL,
    useful_life_months SMALLINT UNSIGNED NULL,
    private_share_bp SMALLINT UNSIGNED NOT NULL DEFAULT 0,
    disposed_on DATE NULL,
    disposal_kind VARCHAR(12) NULL,
    proceeds_cents INT NULL,
    note VARCHAR(500) NULL,
    created_at DATETIME NOT NULL,
    updated_at DATETIME NOT NULL,
    KEY fixed_assets_acquired (acquired_on, id),
    CONSTRAINT fixed_assets_invoice_fk FOREIGN KEY (incoming_invoice_id) REFERENCES incoming_invoices (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
