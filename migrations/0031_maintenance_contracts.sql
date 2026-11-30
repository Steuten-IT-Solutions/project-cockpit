-- Maintenance contracts of the company apps (Kompanie-Apps) are kept in the ERP.
-- An article can carry a billing rhythm (e.g. "Wartung jährlich" = 12 months); choosing it
-- in a recurring invoice sets that interval.
ALTER TABLE catalog_items
    ADD COLUMN interval_months TINYINT UNSIGNED NULL;

-- maintenance = 1: the recurring invoice is the maintenance contract of the company app in
-- project_id. renews = 0: the contract is not renewed any more, so no further drafts are
-- created and the app shows when maintenance ends. Both default to the behaviour so far.
ALTER TABLE subscriptions
    ADD COLUMN maintenance TINYINT(1) NOT NULL DEFAULT 0,
    ADD COLUMN renews TINYINT(1) NOT NULL DEFAULT 1;

-- The last value the cockpit wrote to a repository variable (KOMPANIE_WARTUNG of the
-- template repository) and which repositories it manages there: lines of other
-- repositories are left as they are. error holds the last failure, shown in the ERP.
CREATE TABLE github_variables (
    name VARCHAR(100) NOT NULL PRIMARY KEY,
    managed TEXT NOT NULL,
    value TEXT NULL,
    synced_at DATETIME NULL,
    error VARCHAR(255) NULL,
    checked_at DATETIME NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
