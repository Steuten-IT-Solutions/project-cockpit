-- The appointment an order is for (kind "job"), when it was sent from "Mein Kalender".
-- appointment_key is the SHA-256 of the appointment's Graph id, as in calendar_event_customers.
-- The start (UTC; all-day: midnight of the date) is kept as the customer read it, so that the
-- calendar can tell when the appointment was moved afterwards.
ALTER TABLE signatures
    ADD COLUMN appointment_key CHAR(64) NULL,
    ADD COLUMN appointment_start DATETIME NULL,
    ADD COLUMN appointment_all_day TINYINT(1) NOT NULL DEFAULT 0,
    ADD KEY signatures_appointment (appointment_key);
