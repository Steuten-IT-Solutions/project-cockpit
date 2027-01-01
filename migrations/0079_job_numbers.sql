-- Orders without a quote (kind "job" in signatures) get a number of their own: AU-2027-0001, from
-- number_sequences (kind "job") like the other documents. It is assigned when the order is
-- prepared, because the customer already reads it before agreeing, and never given out twice: a
-- discarded order leaves a gap. Older orders keep their name "Auftrag Nr. <id>" (number NULL).
ALTER TABLE signatures
    ADD COLUMN number VARCHAR(30) NULL,
    ADD UNIQUE KEY signatures_number (number);
