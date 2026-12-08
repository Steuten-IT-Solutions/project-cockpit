-- Price list per article: prices that replace the article's own price, either for every
-- customer or for one customer (customer_id), optionally only from valid_from and/or until
-- valid_until (both days inclusive, NULL = open). When an article is added to an invoice,
-- quote, order or recurring invoice, the price valid for that customer on that day is
-- proposed: a customer's own price before a general one, the latest start before an older
-- one. Documents keep the price they were written with; this table only proposes.
CREATE TABLE catalog_prices (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    catalog_item_id INT UNSIGNED NOT NULL,
    customer_id INT UNSIGNED NULL,
    unit_price_cents INT UNSIGNED NOT NULL,
    valid_from DATE NULL,
    valid_until DATE NULL,
    note VARCHAR(255) NULL,
    created_at DATETIME NOT NULL,
    KEY catalog_prices_item (catalog_item_id),
    KEY catalog_prices_customer (customer_id),
    CONSTRAINT catalog_prices_item_fk FOREIGN KEY (catalog_item_id) REFERENCES catalog_items (id) ON DELETE CASCADE,
    CONSTRAINT catalog_prices_customer_fk FOREIGN KEY (customer_id) REFERENCES customers (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
