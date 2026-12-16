-- free = 1: a maintenance contract given free of charge and without end (e.g. for clubs the
-- owner supports). It never creates invoices, KOMPANIE_WARTUNG lists the app as
-- "unbefristet", and the app shows that instead of a renewal amount. Only meaningful
-- together with maintenance = 1 (the form enforces it).
ALTER TABLE subscriptions
    ADD COLUMN free TINYINT(1) NOT NULL DEFAULT 0 AFTER renews;
