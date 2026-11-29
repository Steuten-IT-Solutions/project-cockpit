-- Costs are no longer entered by hand: the costs page sums the incoming invoices
-- (app/shared/lib/expenses.ts). The owner decided on 2026-11-29 to delete the old manual
-- entries. The PHP cockpit (rollback only) already shows project pages without this table.
DROP TABLE IF EXISTS costs;
