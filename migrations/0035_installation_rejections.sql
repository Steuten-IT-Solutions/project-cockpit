-- The last report of a known installation that the status receiver refused, and why
-- (app/server/lib/status/receiver.ts). Until a later report is accepted, the cockpit warns
-- "Meldung abgelehnt" at once instead of "Kein Lebenszeichen" two hours later.
ALTER TABLE installations
  ADD COLUMN rejected_at DATETIME NULL AFTER last_heartbeat,
  ADD COLUMN rejected_code VARCHAR(40) NULL AFTER rejected_at;
