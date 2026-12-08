-- "Mein Kalender": the customer an appointment is for. Appointments live in Microsoft 365, so
-- the link is kept here by the appointment's Graph id (for a series: the id of the series
-- itself, so all its appointments share the customer). event_key is the SHA-256 of event_id
-- (hex), because the id is too long for a unique key. Each user only links their own
-- appointments; a deleted user takes their links along. Customers are archived, not deleted.
CREATE TABLE calendar_event_customers (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    user_id INT UNSIGNED NOT NULL,
    event_key CHAR(64) NOT NULL,
    event_id VARCHAR(512) NOT NULL,
    customer_id INT UNSIGNED NOT NULL,
    created_at DATETIME NOT NULL,
    updated_at DATETIME NOT NULL,
    UNIQUE KEY calendar_event_customers_event (user_id, event_key),
    KEY calendar_event_customers_customer (customer_id),
    CONSTRAINT calendar_event_customers_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE,
    CONSTRAINT calendar_event_customers_customer_fk FOREIGN KEY (customer_id) REFERENCES customers (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
