-- Customer categories (Kundenkategorien), e.g. "Privat", "Verein", "Firma": each customer can
-- belong to one (customers.category_id, NULL = none). A price-list entry can apply to a
-- category (catalog_prices.category_id) instead of every customer or one customer; when a
-- price is proposed, a customer's own price comes first, then its category's, then the price
-- for every customer, then the article's own price. Categories are archived, not deleted.
CREATE TABLE customer_categories (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    name VARCHAR(100) NOT NULL,
    created_at DATETIME NOT NULL,
    archived_at DATETIME NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

ALTER TABLE customers
    ADD COLUMN category_id INT UNSIGNED NULL,
    ADD CONSTRAINT customers_category FOREIGN KEY (category_id) REFERENCES customer_categories (id);

-- At most one of customer_id and category_id is set (the code keeps it so); both NULL = every customer.
ALTER TABLE catalog_prices
    ADD COLUMN category_id INT UNSIGNED NULL AFTER customer_id,
    ADD KEY catalog_prices_category (category_id),
    ADD CONSTRAINT catalog_prices_category_fk FOREIGN KEY (category_id) REFERENCES customer_categories (id);
