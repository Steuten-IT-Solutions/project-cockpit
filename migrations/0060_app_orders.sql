-- Orders of the club app from the company website (page /vereins-app/bestellen/), see
-- app/server/lib/website/order.ts. A submission only lands here: anyone can send the form, so
-- it must not write into customers or invoices by itself. "Annehmen" on the page
-- "Bestellungen" creates customer, invoice draft and maintenance contract in one step.
--
-- status: open, accepted or rejected (decided_at: when it stopped being open).
-- maintenance_months: 12 (yearly) or 1 (monthly), the rhythm from the second year on; NULL: the club
--   wants no maintenance after the first year (maintenance_cents is 0 then).
-- setup_cents / maintenance_cents: the prices the website showed when the order was sent. They
--   are what was agreed, so the invoice uses them even if the article costs something else later.
-- platform: wordpress, webspace or unsure (where the app will run).
-- main_color, accent_color: "#rrggbb", or NULL when the club has not decided yet.
-- logo: the uploaded file as it came; logo_type is its type as recognized from its content.
-- terms_version: which version of the terms the club agreed to.
-- customer_id, invoice_id, subscription_id: what accepting created.
CREATE TABLE app_orders (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    status VARCHAR(10) NOT NULL DEFAULT 'open',
    language CHAR(2) NOT NULL DEFAULT 'de',
    club VARCHAR(100) NOT NULL,
    first_name VARCHAR(50) NOT NULL,
    last_name VARCHAR(50) NOT NULL,
    position VARCHAR(80) NOT NULL,
    email VARCHAR(190) NOT NULL,
    phone VARCHAR(40) NULL,
    street VARCHAR(100) NOT NULL,
    postcode VARCHAR(10) NOT NULL,
    city VARCHAR(80) NOT NULL,
    platform VARCHAR(10) NOT NULL,
    maintenance_months TINYINT UNSIGNED NULL,
    setup_cents INT NOT NULL,
    maintenance_cents INT NOT NULL,
    main_color CHAR(7) NULL,
    accent_color CHAR(7) NULL,
    logo MEDIUMBLOB NULL,
    logo_type VARCHAR(20) NULL,
    terms_version VARCHAR(20) NULL,
    note TEXT NULL,
    customer_id INT UNSIGNED NULL,
    invoice_id INT UNSIGNED NULL,
    subscription_id INT UNSIGNED NULL,
    created_at DATETIME NOT NULL,
    decided_at DATETIME NULL,
    KEY app_orders_status (status, id),
    CONSTRAINT app_orders_customer_fk FOREIGN KEY (customer_id) REFERENCES customers (id) ON DELETE SET NULL,
    CONSTRAINT app_orders_invoice_fk FOREIGN KEY (invoice_id) REFERENCES invoices (id) ON DELETE SET NULL,
    CONSTRAINT app_orders_subscription_fk FOREIGN KEY (subscription_id) REFERENCES subscriptions (id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
