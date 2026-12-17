-- Optional reason for a discount ("Treuerabatt", "Kulanz"), printed beside the discount and sent
-- as the line allowance reason (BT-139) in the e-invoice. NULL = none (or no discount).
ALTER TABLE time_entries
    ADD COLUMN discount_reason VARCHAR(100) NULL AFTER discount_bp;
ALTER TABLE invoice_lines
    ADD COLUMN discount_reason VARCHAR(100) NULL AFTER discount_bp;
ALTER TABLE sales_lines
    ADD COLUMN discount_reason VARCHAR(100) NULL AFTER discount_bp;
ALTER TABLE subscription_lines
    ADD COLUMN discount_reason VARCHAR(100) NULL AFTER discount_bp;
