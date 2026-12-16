-- Months whose open time entries were turned into invoice drafts by the monthly run (one
-- draft per customer on the 1st of the next month, from 06:00 local time). A month is recorded only
-- when every customer's draft was created, so a failed run is repeated 15 minutes later.
CREATE TABLE time_billing_runs (
    month CHAR(7) NOT NULL PRIMARY KEY,
    drafts INT UNSIGNED NOT NULL,
    ran_at DATETIME NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- The months before this feature count as done: open entries from back then are not billed
-- unasked on the first run. The first automatic run is on the 1st of next month.
INSERT INTO time_billing_runs (month, drafts, ran_at)
    VALUES (DATE_FORMAT(UTC_TIMESTAMP() - INTERVAL 1 MONTH, '%Y-%m'), 0, UTC_TIMESTAMP());
