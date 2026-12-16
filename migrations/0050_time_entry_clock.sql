-- Start and end of the work for hourly time entries: the quantity is then computed from
-- them, rounded up to started quarter hours. NULL for flat services (other units) and for
-- entries recorded before, which keep their typed quantity.
ALTER TABLE time_entries
    ADD COLUMN start_time TIME NULL AFTER description,
    ADD COLUMN end_time TIME NULL AFTER start_time;
